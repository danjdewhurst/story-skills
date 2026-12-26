import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { createEntity, createStoryProject, projectActions, validateProject } from "../src/story.js";
import { memoryIo, messages, reusableFixture, writeMarkdown } from "./helpers.js";

const emptyBook = reusableFixture("story-next-", (cwd) => path.basename(createStoryProject({ cwd, title: "Gull" }).root));

function newProject() {
  const { copy, value } = emptyBook();
  return path.join(copy, value);
}

function actionLines(root, options) {
  return projectActions(root, options).actions.map((item) => `[${item.priority}] ${item.title}: ${item.detail}`).join("\n");
}

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function writeChapter(root, number, body, extra = "status: draft") {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: Chapter ${number}\nnumber: ${number}\n${extra}`, `## Chapter Text\n\n${body}\n`);
}

describe("#109 discovered chapters", () => {
  function reconcile(root) {
    return actionLines(root).split("\n").find((line) => line.includes("Reconcile discovered chapters")) ?? "";
  }

  test("post-hoc notes below ## Chapter Text do not count", () => {
    const root = newProject();
    createEntity(root, { kind: "chapter", name: "Relief", number: 1, mode: "discovered" });
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.appendFileSync(chapter, "\nShe climbed.\n\n## Chapter Notes (post-hoc)\n\n- TODO: add Harry Rowe file.\n");
    expect(reconcile(root)).toContain("chapter-01");
    const text = fs.readFileSync(chapter, "utf8").replace("\n## Chapter Notes (post-hoc)\n\n- TODO: add Harry Rowe file.\n", "");
    fs.writeFileSync(chapter, text.replace("## Chapter Text", "## Chapter Notes (post-hoc)\n\n- Reconciled.\n\n## Chapter Text"));
    expect(reconcile(root)).toBe("");
  });

  test("a draft-mode: discovered project flags drafted chapters with no mode", () => {
    const root = newProject();
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^status: /m, "draft-mode: discovered\nstatus: "));
    createEntity(root, { kind: "chapter", name: "Planned", number: 1 });
    expect(reconcile(root)).toBe("");
    createEntity(root, { kind: "chapter", name: "Two", number: 2 });
    fs.appendFileSync(path.join(root, "chapters", "chapter-02.md"), "\nA boy waved.\n");
    expect(reconcile(root)).toContain("for chapter-02.");
  });

  test("mode and draft-mode are enums", () => {
    const root = newProject();
    expect(() => createEntity(root, { kind: "chapter", name: "Three", number: 3, mode: "pantsed" })).toThrow('Unsupported chapter mode "pantsed"');
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace(/^mode: .*$/m, "mode: discoverd"));
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^status: /m, "draft-mode: pantsed\nstatus: "));
    const errors = messages(validateProject(root).errors);
    expect(errors).toContain("chapters/chapter-01.md frontmatter field mode has unsupported value discoverd");
    expect(errors).toContain("story.md frontmatter field draft-mode has unsupported value pantsed");
  });
});

describe("#564 continuity warning count in next", () => {
  test("the continuity warnings action says warning for one and warnings for more", () => {
    const root = newProject();
    // A drafted chapter that continuity/state.md has not caught up with is
    // one warning; a promise planted three chapters back with no payoff, a
    // second.
    writeChapter(root, 1, "Words.");
    expect(actionLines(root)).toContain("[P1] Review continuity warnings: Run story continuity . and review 1 continuity warning.\n");
    for (const number of [2, 3, 4]) {
      writeChapter(root, number, "Words.");
    }
    writeMarkdown(path.join(root, "continuity", "promises", "the-letter.md"), "title: The Letter\nstatus: planted\nplanted: chapter-01", "# The Letter\n");
    expect(actionLines(root)).toContain("[P1] Review continuity warnings: Run story continuity . and review 2 continuity warnings.\n");
  });
});

describe("#111 validation warnings in next", () => {
  test("validate warnings get an action instead of the healthy fallback", () => {
    const root = newProject();
    createEntity(root, { kind: "matter", name: "Dedication" });
    const lines = actionLines(root);
    expect(lines).toContain("[P1] Review validation warnings: Run story validate . and review 1 warning.");
    expect(lines).not.toContain("mechanically healthy");
  });

  test("stale word counts and missing scenes keep their own actions only", () => {
    const root = newProject();
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    fs.appendFileSync(path.join(root, "chapters", "chapter-01.md"), "\nShe climbed the steps.\n");
    const lines = actionLines(root);
    expect(lines).toContain("Refresh word counts");
    expect(lines).toContain("Add scene records");
    expect(lines).not.toContain("Review validation warnings");
  });

  test("a chapter declaring one word, or none, is a word-count action only", () => {
    const root = newProject();
    const { file } = createEntity(root, { kind: "chapter", name: "One", number: 1 });
    const empty = fs.readFileSync(file, "utf8");
    for (const edit of [(text) => text.replace(/^word-count: .*\n/m, ""), (text) => text.replace(/^word-count: .*$/m, "word-count: 1")]) {
      fs.writeFileSync(file, `${edit(empty)}\nShe climbed the steps.\n`);
      expect(messages(validateProject(root).warnings).some((warning) => /has no word-count|declares 1 word but/.test(warning))).toBe(true);
      const lines = actionLines(root);
      expect(lines).toContain("Refresh word counts");
      expect(lines).not.toContain("Review validation warnings");
    }
  });
});

describe("#1140 link warnings in next", () => {
  // Chapter 1 offers one choice, to chapter 3, so nothing leads to the others.
  function branching(...unreachable) {
    const root = newProject();
    writeChapter(root, 1, "Words.", "status: draft\nchoices:\n  - text: Go on\n    to: chapter-03");
    for (const number of [3, ...unreachable]) {
      writeChapter(root, number, "Words.");
    }
    return root;
  }

  test("a links warning gets an action in next and doctor", () => {
    const root = branching(2);
    expect(actionLines(root)).toContain("[P1] Review link warnings: Run story links . and review 1 warning.\n");
    expect(invoke(root, ["doctor"]).out).toContain("- [P1] Review link warnings: Run story links . and review 1 warning.\n");
    expect(actionLines(branching(2, 4))).toContain("[P1] Review link warnings: Run story links . and review 2 warnings.\n");
  });

  test("a links warning turned off in story.md, or made an error, is not one to review", () => {
    for (const level of ["off", "error"]) {
      const root = branching(2);
      const story = path.join(root, "story.md");
      fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^status: /m, `severity:\n  - warning: unreachable-chapter\n    level: ${level}\nstatus: `));
      const { out } = invoke(root, ["next", "."]);
      expect(out).toContain("Review continuity warnings");
      expect(out).not.toContain("Review link warnings");
      expect(out.includes("Fix broken references")).toBe(level === "error");
    }
  });

  test("a project whose only finding is a links warning is not called healthy", () => {
    const root = branching(2);
    for (const number of [1, 2, 3]) {
      createEntity(root, { kind: "scene", name: `Scene ${number}`, chapter: `chapter-0${number}` });
    }
    const state = path.join(root, "continuity", "state.md");
    fs.writeFileSync(state, fs.readFileSync(state, "utf8").replace(/^current-chapter: 0/m, "current-chapter: 3"));
    invoke(root, ["reindex", "."]);
    invoke(root, ["wordcount", ".", "--write"]);
    const maintenance = projectActions(root).actions.filter((item) => item.priority !== "P2");
    expect(maintenance.map((item) => item.title)).toEqual(["Review link warnings"]);
  });
});

describe("#77 next drafts an empty outlined chapter before adding one", () => {
  test("suggests the first chapter with no prose", () => {
    const root = newProject();
    createEntity(root, { kind: "chapter", name: "Chapter 1", number: 1 });
    const result = invoke(path.dirname(root), ["next", root]);
    expect(result.out).toContain("[P2] Draft chapter 1: chapters/chapter-01.md has no prose yet (status outline)");
    expect(result.out).not.toContain("Draft chapter 2");
  });

  test("suggests a new chapter once every chapter has prose", () => {
    const root = newProject();
    writeChapter(root, 1, "Some drafted words here.");
    const text = invoke(path.dirname(root), ["next", root]).out;
    expect(text).toContain("Draft chapter 2");
    expect(text).toContain("story add chapter");
  });
});

describe("reports and views", () => {
  test("next suggests commands for the path the user typed", () => {
    const root = newProject();
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    // A chapter number gap is a continuity warning.
    createEntity(root, { kind: "chapter", name: "Three", number: 3 });
    const cwd = path.dirname(root);
    const result = invoke(cwd, ["next", path.basename(root)]);
    expect(result.out).toContain(`Run story continuity ${path.basename(root)} and`);
    expect(invoke(root, ["next"]).out).toContain("Run story continuity . and");
  });
});

describe("sweep fixes", () => {
  test("next stops suggesting chapters for a finished book and sorts by priority", () => {
    const root = newProject();
    createEntity(root, { kind: "character", name: "Mara" });
    createEntity(root, { kind: "arc", name: "Main", status: "resolved" });
    const actions = projectActions(root).actions;
    expect(actions.map((item) => item.title).join("\n")).not.toContain("Draft chapter");
    const priorities = actions.map((item) => item.priority);
    expect(priorities).toEqual([...priorities].sort());
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/status: \w+/, "status: complete"));
    fs.rmSync(path.join(root, "plot", "arcs", "main.md"));
    expect(projectActions(root).actions.map((item) => item.title).join("\n")).not.toContain("Draft chapter");
  });

  test("next asks for post-hoc notes on discovered chapters", () => {
    const root = newProject();
    createEntity(root, { kind: "chapter", name: "One", number: 1, mode: "discovered" });
    const titles = () => projectActions(root).actions.map((item) => `${item.title}: ${item.detail}`).join("\n");
    expect(titles()).toContain("Reconcile discovered chapters: Run the discovery-drafting reconcile loop and add ## Chapter Notes (post-hoc) for chapter-01.");
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace("## Chapter Text", "## Chapter Notes (post-hoc)\n\nFound the harbour.\n\n## Chapter Text"));
    expect(titles()).not.toContain("Reconcile discovered chapters");
  });
});
