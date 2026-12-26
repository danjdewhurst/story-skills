import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { DEFAULT_PASSES, formatPasses, nextPass, passChecks, readPasses, updatePasses } from "../src/passes.js";
import { createEntity, createStoryProject, formatActionReport, projectActions, projectPasses, validateProject } from "../src/story.js";
import { makeTempDir, memoryIo, messages, reusableFixture, whileWriting, writeMarkdown } from "./helpers.js";

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

const newBook = reusableFixture("story-passes-", (cwd) => path.basename(createStoryProject({ cwd, title: "Revise Me", force: false }).root));

function project() {
  const { copy, value } = newBook();
  return { root: path.join(copy, value), cwd: copy };
}

function setStoryField(root, text) {
  const storyPath = path.join(root, "story.md");
  const raw = fs.readFileSync(storyPath, "utf8");
  fs.writeFileSync(storyPath, raw.replace("schema-version: 2\n", `schema-version: 2\n${text}\n`), "utf8");
}

function reviewProject(fields = "") {
  const { root, cwd } = project();
  if (fields !== "") {
    setStoryField(root, fields);
  }
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nWords.\n");
  return { root, cwd };
}

describe("story passes", () => {
  test("finishing and restarting a chapter pass keeps notes between keys (#959)", () => {
    const { root } = reviewProject();
    const file = path.join(root, "chapters", "chapter-01.md");
    const passes = (...args) => invoke(root, ["passes", "--chapter", "1", ...args]);
    expect(passes("--init").code).toBe(0);
    const note = "  - pass: structure\n\n    # move the storm before the trial\n";
    const before = fs.readFileSync(file, "utf8").replace("  - pass: structure\n", note);
    fs.writeFileSync(file, before);

    expect(passes("--done", "structure").code).toBe(0);
    const done = fs.readFileSync(file, "utf8");
    expect(done).toContain(note + "    status: done\n    reviewed-hash:");
    const reminder = "\n    # check the storm again";
    fs.writeFileSync(file, done.replace("    reviewed-hash:", reminder + "\n    reviewed-hash:"));
    expect(passes("--start", "structure").code).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(before.replace("status: pending", "status: in-progress\n" + reminder));
  });

  test("keeps story.md when it is saved after it was read (#547)", () => {
    const { root } = project();
    const storyPath = path.join(root, "story.md");
    const saved = fs.readFileSync(storyPath, "utf8").replace("schema-version: 2\n", "schema-version: 2\ndeadline: 2027-01-01\n");
    const spy = whileWriting(storyPath, () => fs.writeFileSync(storyPath, saved));
    try {
      expect(() => projectPasses(root, { init: true })).toThrow("story.md changed on disk while story was updating it, so it was left as it is");
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(storyPath, "utf8")).toBe(saved);
  });

  test("init adds the ladder, start and done mark passes, and the rest of story.md is kept", () => {
    const { root } = project();
    const before = fs.readFileSync(path.join(root, "story.md"), "utf8");
    expect(projectPasses(root)).toEqual({ passes: [], changed: false });

    const init = projectPasses(root, { init: true });
    expect(init.changed).toBe(true);
    expect(init.passes.map((entry) => entry.pass)).toEqual(["structure", "character", "theme", "continuity", "pacing", "line", "copyedit", "proof"]);
    expect(projectPasses(root, { init: true }).changed).toBe(false);

    projectPasses(root, { start: "structure" });
    projectPasses(root, { done: "character", start: "dialect-pass" });
    const passes = readPasses({ "revision-passes": projectPasses(root).passes });
    expect(passes.slice(0, 2)).toEqual([{ pass: "structure", status: "in-progress" }, { pass: "character", status: "done" }]);
    expect(passes[passes.length - 1]).toEqual({ pass: "dialect-pass", status: "in-progress" });

    const after = fs.readFileSync(path.join(root, "story.md"), "utf8");
    expect(after.split("---")[2]).toBe(before.split("---")[2]);
    expect(after).toContain("  - pass: structure\n    status: in-progress");
    expect(messages(validateProject(root).errors)).toEqual([]);
  });

  test("update and next follow the ladder", () => {
    expect(() => updatePasses([], { done: "Not Kebab" })).toThrow("Revision pass names must be kebab-case, got Not Kebab");
    expect(nextPass([{ pass: "a", status: "done" }, { pass: "b", status: "pending" }, { pass: "c", status: "in-progress" }])).toEqual({ pass: "c", status: "in-progress" });
    expect(nextPass([{ pass: "a", status: "done" }])).toBe(null);
    expect(readPasses({ "revision-passes": "nope" })).toEqual([]);
    expect(readPasses({ "revision-passes": [{ pass: "a" }, "junk"] })).toEqual([{ pass: "a", status: "pending" }]);
  });

  test("format shows the default ladder, progress marks, and the next pass", () => {
    expect(formatPasses([])).toContain("Run story passes --init to add the default ladder");
    const text = formatPasses([{ pass: "structure", status: "done" }, { pass: "custom", status: "in-progress" }, { pass: "proof", status: "pending" }]);
    expect(text).toContain("Revision passes: 1 of 3 done");
    expect(text).toContain("[x] structure - Order of events");
    expect(text).toContain("[~] custom\n");
    expect(text).toContain("[ ] proof - Typos and layout");
    expect(text).toContain("Next: custom (in progress); mark it with story passes --done custom");
    expect(formatPasses([{ pass: "proof", status: "done" }])).toContain("All passes done.");
  });

  test("validate rejects malformed pass lists", () => {
    const { root } = project();
    setStoryField(root, "revision-passes:\n  - pass: Bad Name\n  - pass: line\n    status: someday\n  - pass: line\n  - loose");
    const errors = messages(validateProject(root).errors);
    expect(errors).toContain("story.md revision pass Bad Name must be a kebab-case name");
    expect(errors).toContain("story.md revision pass line has unsupported status someday");
    expect(errors).toContain("story.md lists revision pass line more than once");
    expect(errors).toContain("story.md frontmatter field revision-passes must contain objects");

    const other = project();
    setStoryField(other.root, "revision-passes: all");
    expect(messages(validateProject(other.root).errors)).toContain("story.md frontmatter field revision-passes must be a list");
  });

  test("story next recommends planning passes, then the next pass, while revising", () => {
    const { root } = project();
    const storyPath = path.join(root, "story.md");
    fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace(/status: \w+/, "status: revising"), "utf8");
    expect(formatActionReport(projectActions(root))).toContain("Plan revision passes");

    projectPasses(root, { init: true, done: "structure" });
    const report = formatActionReport(projectActions(root));
    expect(report).toContain("Revision pass: character");
    expect(report).toContain("story voices");
    expect(report).toContain("story passes --done character");

    projectPasses(root, { start: "house-style" });
    expect(formatActionReport(projectActions(root))).toContain("Work through this pass. Mark it with story passes --done house-style.");
  });

  test("story next lists actions by priority and keeps ties in insertion order", () => {
    const { root } = project();
    const storyPath = path.join(root, "story.md");
    fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace(/status: \w+/, "status: revising"), "utf8");
    createEntity(root, { kind: "question", name: "Who lit the fire" });
    createEntity(root, { kind: "chapter", name: "Chapter 1", number: 1 });
    projectPasses(root, { init: true });

    const actions = projectActions(root).actions.map((item) => `${item.priority} ${item.title}`);
    expect(actions).toEqual([
      "P1 Add scene records",
      "P1 Revision pass: structure",
      "P2 Track open questions",
      // A book under revision gets no "Draft chapter" suggestion.
      "P2 Create first character"
    ]);
  });

  test.each(["story.md", "chapters/chapter-01.md"])("reports unreadable revision passes in %s", (file) => {
    const { root, cwd } = reviewProject();
    fs.writeFileSync(path.join(root, file), "---\ntitle: Broken\n      - boat\n---\n");
    for (const flags of [[], ["--chapter", "chapter-01"], ["--chapter", "1"], ["--json"]]) {
      const result = invoke(cwd, ["passes", root, ...flags]);
      expect(result.code).toBe(3);
      expect(result.err + result.out).toContain(`${file}: Unsupported frontmatter line: - boat (line 3)`);
      if (flags.includes("--json")) expect(JSON.parse(result.out).ok).toBe(false);
    }
  });

  test("a broken chapter does not block a pass on another chapter", () => {
    const { root, cwd } = reviewProject();
    fs.writeFileSync(path.join(root, "chapters/chapter-02.md"), "---\ntitle: [broken\n---\n");
    expect(invoke(cwd, ["passes", root]).code).toBe(3);
    expect(invoke(cwd, ["passes", root, "--chapter", "1", "--done", "line"]).code).toBe(0);
    expect(invoke(cwd, ["passes", root, "--chapter", "chapter-01"]).code).toBe(0);
  });

  test("CLI prints the checklist and reports updates", () => {
    const { root, cwd } = project();
    const result = invoke(cwd, ["passes", root, "--init", "--start", "structure"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("Updated revision-passes in story.md");
    expect(result.out).toContain("[~] structure");
    const quiet = invoke(cwd, ["passes", root]);
    expect(quiet.out).not.toContain("Updated");

    fs.writeFileSync(path.join(root, "story.md"), "---\ntitle: Broken\n      - boat\n---\n", "utf8");
    const broken = invoke(cwd, ["passes", root, "--done", "proof"]);
    expect(broken.code).toBe(3);
    expect(broken.err).toContain("story.md: Unsupported frontmatter line");
  });
});

describe("#76 revision pass checks", () => {
  test("check commands name the project path", () => {
    const structure = DEFAULT_PASSES.find((entry) => entry.pass === "structure");
    expect(passChecks(structure, ".")).toEqual(["story timeline", "story pacing", "story diagram arcs"]);
    expect(passChecks(structure, "book")).toEqual(["story timeline book", "story pacing book", "story diagram arcs --path book"]);
    const proof = DEFAULT_PASSES.find((entry) => entry.pass === "proof");
    expect(passChecks(proof, "book")).toEqual(["story build book --format print", "story build book --format html"]);
  });

  test("story next from the parent folder prints runnable checks", () => {
    const cwd = makeTempDir();
    const root = createStoryProject({ cwd, title: "Book", dir: "book", force: false }).root;
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^status: \w+/m, "status: revising"));
    expect(invoke(cwd, ["passes", "book", "--init"]).code).toBe(0);
    expect(invoke(cwd, ["next", "book"]).out).toContain("Run story timeline book, story pacing book, story diagram arcs --path book. Mark it with story passes book --done structure.");
  });
});

describe("review fixes", () => {
  test("pass updates keep extra fields and refuse to rewrite a malformed list", () => {
    const { root } = reviewProject("revision-passes:\n  - pass: structure\n    status: pending\n    note: check act two");
    projectPasses(root, { done: "structure" });
    expect(fs.readFileSync(path.join(root, "story.md"), "utf8")).toContain("  - pass: structure\n    status: done\n    note: check act two");

    const broken = reviewProject("revision-passes:\n  - pass: Bad Name");
    expect(() => projectPasses(broken.root, { init: true })).toThrow("Fix revision-passes in story.md before changing it");
  });
});

describe("reports and views", () => {
  test("passes notes a custom pass that looks like a typo", () => {
    const { root } = project();
    const result = projectPasses(root, { done: "strucutre" });
    expect(result.notes).toEqual(["Added custom pass strucutre, which is not in the default ladder; did you mean structure?"]);
    expect(projectPasses(root, { done: "structure" }).notes).toEqual([]);
    expect(projectPasses(root, { done: "prose-continuity" }).notes).toEqual([
      "Added custom pass prose-continuity, which is not in the default ladder"
    ]);
    const cli = invoke(path.dirname(root), ["passes", root, "--start", "sensitivity-read"]);
    expect(cli.err).toContain("note: Added custom pass sensitivity-read, which is not in the default ladder\n");
  });
});

describe("sweep fixes", () => {
  test("passes hints use the path the user typed", () => {
    const { root } = project();
    const typed = path.basename(root);
    expect(invoke(path.dirname(root), ["passes", typed]).out).toContain(`Run story passes ${typed} --init`);
    expect(invoke(path.dirname(root), ["passes", typed, "--start", "structure"]).out).toContain(`mark it with story passes ${typed} --done structure`);
  });
});

test("continuity queues changed prose and points to reviewed chapters with a shared cast", () => {
  const { root } = reviewProject();
  const file = number => path.join(root, "chapters", `chapter-0${number}.md`);
  writeMarkdown(path.join(root, "characters", "mara.md"), "name: Mara", "# Mara");
  writeMarkdown(file(1), "title: One\nnumber: 1\nstatus: draft\ncharacters: [mara]", "## Chapter Text\n\nMara lost a hand.");
  writeMarkdown(file(2), "title: Two\nnumber: 2\nstatus: draft", "## Chapter Text\n\nMara clapped.");
  writeMarkdown(path.join(root, "scenes", "concert.md"), "chapter: chapter-02\ncharacters: [mara]", "# Concert");
  writeMarkdown(file(3), "title: Three\nnumber: 3\nstatus: draft", "## Chapter Text\n\nRain fell.");
  writeMarkdown(file(4), "title: Four\nnumber: 4\nstatus: outline", "A plan.");
  const queue = () => JSON.parse(invoke(root, ["continuity", "--json"]).out).data.proseReview;
  const hash = expect.stringMatching(/^[a-f0-9]{12}$/);
  projectPasses(root, { chapter: "1", done: "continuity" });
  expect(queue()).toEqual({
    targets: [1, 2, 3].map(n => ({ id: `chapter-0${n}`, hash, reason: "unreviewed" })),
    related: []
  });
  for (const chapter of ["1", "2", "3"]) projectPasses(root, { chapter, done: "prose-continuity" });
  expect(queue()).toEqual({ targets: [], related: [] });
  const before = fs.readFileSync(file(2), "utf8");
  const changed = before.replace("clapped", "played piano");
  fs.writeFileSync(file(2), changed);
  expect(queue()).toEqual({ targets: [{ id: "chapter-02", hash, reason: "changed" }], related: [{ id: "chapter-01", shared: ["mara"] }] });
  expect(fs.readFileSync(file(2), "utf8")).toBe(changed);
  writeMarkdown(path.join(root, "characters", "ben.md"), "name: Ben", "# Ben");
  for (const number of [2, 3]) {
    const chapter = fs.readFileSync(file(number), "utf8");
    fs.writeFileSync(file(number), chapter.replace("status: draft", "status: draft\ncharacters: [mara, ben]"));
  }
  expect(queue().related).toEqual([{ id: "chapter-03", shared: ["ben", "mara"] }, { id: "chapter-01", shared: ["mara"] }]);
  projectPasses(root, { chapter: "1", start: "prose-continuity" });
  expect(queue().targets.map(row => row.reason)).toEqual(["changed", "unreviewed"]);
  projectPasses(root, { chapter: "1", done: "prose-continuity" });
  const duplicate = before.replace("revision-passes:", "revision-passes:\n  - pass: prose-continuity\n    status: pending");
  fs.writeFileSync(file(2), duplicate);
  expect(queue().targets[0].reason).toBe("unreviewed");
  fs.writeFileSync(file(2), before.replace(/reviewed-hash: .*/, ""));
  expect(queue().targets).toEqual([{ id: "chapter-02", hash, reason: "unreviewed" }]);
});

test("a prose review can only confirm the version the agent read", () => {
  const { root } = reviewProject();
  const file = path.join(root, "chapters", "chapter-01.md");
  writeMarkdown(file, "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nWords.\n\n---\n\n```\n7194\n```\n");
  const target = () => JSON.parse(invoke(root, ["continuity", "--json"]).out).data.proseReview.targets[0];
  const { hash } = target();
  const done = ["passes", "--chapter", "1", "--done", "prose-continuity", "--expect-hash", hash];
  expect(invoke(root, ["passes", "--expect-hash", hash]).code).toBe(2);
  expect(invoke(root, [...done.slice(0, -1), "invalid"]).code).toBe(2);
  expect(invoke(root, done).err).toBe("");
  expect(target()).toBeUndefined();
  const saved = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, saved + "\n\n");
  expect(target()).toBeUndefined();
  for (const edit of [saved.replace("One", "Two"), saved.replace("7194", "7195"), saved.replace("\n---\n\n```", "\n\n```")]) {
    fs.writeFileSync(file, edit);
    expect(target().reason).toBe("changed");
    expect(projectPasses(root, { chapter: "1" }).passes[0].status).toBe("stale");
    expect(invoke(root, done).code).toBe(3);
    expect(fs.readFileSync(file, "utf8")).toBe(edit);
  }
  expect(invoke(root, ["passes", "--chapter", "1", "--done", "prose-contiunity"]).err).toContain("did you mean prose-continuity");
});
