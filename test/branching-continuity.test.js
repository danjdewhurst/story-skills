import { artifactsGoneSince } from "../src/continuity.js";
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { chapterChronology } from "../src/chronology.js";
import { buildContext } from "../src/context.js";
import { characterLifeline } from "../src/deaths.js";
import { checkProjectContinuity, createStoryProject, entityStateAtChapter, knowledgeAtChapter, scanProject, validateProject } from "../src/story.js";
import { reusableFixture, writeMarkdown } from "./helpers.js";

// Path-sensitive continuity for branching books (#358): a death, fact, or
// change on one branch does not reach its sibling branches.

const emptyBook = reusableFixture("story-branches-", (cwd) => {
  createStoryProject({ cwd, title: "Branches", force: false });
});

function project() {
  return path.join(emptyBook().copy, "branches");
}

function id(number) {
  return `chapter-${String(number).padStart(2, "0")}`;
}

// `links` is the list of chapter numbers the chapter's choices lead to.
function chapter(root, number, { links = [], cast = [], extra = "" } = {}) {
  const choices = links.length === 0 ? "" : `choices:\n${links.map((to) => `  - text: Go to ${to}\n    to: ${id(to)}\n`).join("")}`;
  const characters = cast.length === 0 ? "characters: []\n" : `characters:\n${cast.map((name) => `  - ${name}\n`).join("")}`;
  writeMarkdown(path.join(root, "chapters", `${id(number)}.md`), `
title: Chapter ${number}
number: ${number}
pov: mara-finn
${characters}${choices}${extra}status: draft
word-count: 0
`, `# Chapter ${number}\n\n## Chapter Text\n\nWords.\n`);
}

function character(root, name, extra = "") {
  writeMarkdown(path.join(root, "characters", `${name}.md`), `
name: ${name}
role: supporting
status: ${/died-in/.test(extra) && !/revived-in/.test(extra) ? "deceased" : "alive"}
${extra}
`, `# ${name}\n`);
}

function setState(root, current, body) {
  const statePath = path.join(root, "continuity", "state.md");
  const raw = fs.readFileSync(statePath, "utf8");
  let next = raw.replace("current-chapter: 0", `current-chapter: ${current}`);
  for (const [key, value] of Object.entries(body)) {
    next = next.replace(`${key}: []`, `${key}:\n${value.trimEnd()}`);
  }
  fs.writeFileSync(statePath, next);
}

function codes(result, code) {
  return [...result.errors, ...result.warnings].filter((finding) => finding.code === code).map((finding) => finding.message);
}

function brassKey(root) {
  writeMarkdown(path.join(root, "worldbuilding", "artifacts", "brass-key.md"), `
name: Brass Key
type: tool
status: active
`, "# Key\n");
}

// One scene in the chapter, with `changes` as its state-changes list.
function scene(root, number, changes) {
  writeMarkdown(path.join(root, "scenes", `${id(number)}-scene-01.md`), `
title: Scene ${number}
chapter: ${id(number)}
scene: 1
pov: mara-finn
characters:
  - mara-finn
state-changes:
${changes}
`, "# Scene\n");
}

// Chapter 1 offers a fight (2) or a flight (3); both lead on to 4.
const diamondBook = reusableFixture("story-diamond-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Diamond", force: false });
  character(root, "mara-finn");
  character(root, "jonas-reed", "died-in: chapter-02");
  chapter(root, 1, { links: [2, 3], cast: ["jonas-reed"] });
  chapter(root, 2, { links: [4], cast: ["jonas-reed"] });
  chapter(root, 3, { links: [4], cast: ["jonas-reed"] });
  chapter(root, 4, { cast: [] });
});

function diamond() {
  return path.join(diamondBook().copy, "diamond");
}

describe("path-sensitive continuity", () => {
  for (const [label, loss, recovery, reference, expected, split] of [
    ["recovery read last", 1, 3, 2, 0],
    ["optional future recovery", 1, 3, 2, 1, true],
    ["recovery read first", 2, 1, 3, 0],
    ["timely recovery on the only path with a loss", 3, 4, 5, 0],
    ["late recovery on the only path with a loss", 6, 4, 5, 1],
    ["timely recovery on just one path", 1, 4, 5, 1]
  ]) {
    test(`dated prop and progression windows: ${label}`, () => {
      const root = diamond();
      brassKey(root);
      character(root, "jonas-reed", `progressions:
  - from: ${id(loss)}
    field: status
    value: deceased
  - from: ${id(recovery)}
    field: status
    value: alive`);
      setState(root, reference, { "object-state": `  - artifact: brass-key
    status: lost
    since: ${id(loss)}
  - artifact: brass-key
    status: active
    since: ${id(recovery)}` });
      const appearance = { cast: ["jonas-reed"], extra: "date: 2025-01-01\nmentions: [brass-key]\n" };
      if (reference === 5) {
        chapter(root, 1, { links: [2, 3], extra: "date: 2018-01-01\n" });
        chapter(root, 2, { links: [6], extra: "date: 2030-01-01\n" });
        chapter(root, 6, { links: [4], extra: "date: 2019-01-01\n" });
        chapter(root, 3, { links: [4], extra: "date: 2020-01-01\n" });
        chapter(root, 4, { links: [5] });
        chapter(root, 5, appearance);
      } else {
        chapter(root, loss, { links: [loss + 1], extra: "date: 2020-01-01\n" });
        chapter(root, recovery, { links: [recovery + 1], extra: "date: 2021-01-01\n" });
        chapter(root, reference, { links: split ? [3, 4] : [reference + 1], ...appearance });
      }
      const result = checkProjectContinuity(root);
      expect(codes(result, "gone-artifact-mentioned")).toHaveLength(expected);
      expect(codes(result, "progression-deceased-in-cast")).toHaveLength(expected);
    });
  }

  test("overlapping losses report both the use and the mention once", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 4, { links: [5] });
    chapter(root, 5);
    scene(root, 5, "  - target: brass-key\n    owner: mara-finn\nmentions: [brass-key]");
    setState(root, 5, { "object-state": `  - artifact: brass-key
    status: lost
  - artifact: brass-key
    status: active
    since: chapter-02
  - artifact: brass-key
    status: destroyed
    since: chapter-04` });
    const result = checkProjectContinuity(root);
    expect(codes(result, "gone-artifact-used")).toHaveLength(1);
    expect(codes(result, "gone-artifact-mentioned")).toHaveLength(1);
  });

  for (const recovered of [false, true]) {
    test(`a second loss after a pre-story loss starts a window only after recovery (recovered: ${recovered})`, () => {
      const root = diamond();
      brassKey(root);
      chapter(root, 4, { links: [5] });
      chapter(root, 5, { extra: "mentions: [brass-key]\n" });
      setState(root, 5, { "object-state": `  - artifact: brass-key
    status: lost
${recovered ? "  - artifact: brass-key\n    status: active\n    since: chapter-02\n" : ""}  - artifact: brass-key
    status: destroyed
    since: chapter-04` });
      expect(artifactsGoneSince(scanProject(root), id(4)).has("brass-key")).toBe(recovered);
      expect(codes(checkProjectContinuity(root), "gone-artifact-mentioned")).toHaveLength(recovered ? 1 : 0);
    });
  }

  for (const death of [2, 3]) {
    test(`a death in chapter ${death} survives a sibling's status at the join (#1063)`, () => {
      const root = diamond();
      character(root, "jonas-reed", `progressions:
  - from: chapter-02
    field: status
    value: ${death === 2 ? "deceased" : "missing"}
  - from: chapter-03
    field: status
    value: ${death === 3 ? "deceased" : "missing"}`);
      chapter(root, 4, { cast: ["jonas-reed"] });
      const messages = codes(checkProjectContinuity(root), "progression-deceased-in-cast");
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(`deceased from ${id(death)}`);
    });
  }

  test("a second death survives a sibling status until the shared recovery (#1063)", () => {
    const root = diamond();
    character(root, "jonas-reed", `died-in: chapter-01
revived-in: chapter-02
progressions:
  - from: chapter-03
    field: status
    value: deceased
  - from: chapter-04
    field: status
    value: missing
  - from: chapter-06
    field: status
    value: alive`);
    chapter(root, 1, { links: [2] });
    chapter(root, 2, { links: [3, 4] });
    chapter(root, 3, { links: [5] });
    chapter(root, 4, { links: [5] });
    chapter(root, 5, { links: [6], cast: ["jonas-reed"] });
    chapter(root, 6, { cast: ["jonas-reed"] });
    const messages = codes(checkProjectContinuity(root), "progression-deceased-in-cast");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("chapter-05");
  });

  test("a pre-story death persists through a join until every path revives the character", () => {
    const root = diamond();
    chapter(root, 4, { cast: ["jonas-reed"] });
    for (const revivals of [[2], [2, 3]]) {
      writeMarkdown(path.join(root, "characters", "jonas-reed.md"), `name: Jonas Reed
role: supporting
status: deceased
progressions:
${revivals.map((n) => `  - from: ${id(n)}\n    field: status\n    value: alive`).join("\n")}`, "# Jonas Reed\n");
      const messages = codes(checkProjectContinuity(root), "deceased-in-cast");
      expect(messages.some((message) => message.includes("chapter-04"))).toBe(revivals.length === 1);
    }
  });

  for (const [history, expected] of [
    [["lost", "active", null], [3, 4]],
    [[null, "lost", "destroyed"], [4]],
    [["lost", "active", "active"], []],
    [["destroyed", "active", "active"], [2, 3, 4]]
  ]) {
    test(`prop custody follows each path through a join: ${history.join(", ")} (#1060)`, () => {
      const root = diamond();
      brassKey(root);
      for (const number of [2, 3, 4]) {
        chapter(root, number, { links: number === 4 ? [] : [4], extra: "mentions: [brass-key]\n" });
      }
      scene(root, 4, "  - target: brass-key\n    field: owner\n    value: mara-finn");
      setState(root, 4, {
        "object-state": history.map((status, i) => status ? `  - artifact: brass-key\n    status: ${status}\n    since: ${id(i + 1)}\n` : "").join("")
      });
      const result = checkProjectContinuity(root);
      expect(codes(result, "gone-artifact-mentioned").map((message) => message.match(/chapter-\d+/)[0])).toEqual(expected.map(id));
      expect(codes(result, "gone-artifact-used")).toHaveLength(expected.includes(4) ? 1 : 0);
    });
  }

  test("a sibling loss cannot hide a destruction on the path to a chapter (#1060)", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 2);
    chapter(root, 4, { extra: "mentions: [brass-key]\n" });
    setState(root, 4, { "object-state": `  - artifact: brass-key
    status: lost
    since: chapter-02
  - artifact: brass-key
    status: destroyed
    since: chapter-03` });
    const messages = codes(checkProjectContinuity(root), "gone-artifact-mentioned");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("since chapter-03");
  });

  test("a death on one branch is not a posthumous appearance on its sibling", () => {
    const root = diamond();
    const result = checkProjectContinuity(root);
    expect(codes(result, "posthumous-appearance")).toEqual([]);
  });

  test("a death still counts on the paths through it", () => {
    const root = diamond();
    chapter(root, 4, { cast: ["jonas-reed"] });
    const messages = codes(checkProjectContinuity(root), "posthumous-appearance");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("chapter-04");
  });

  test("a revival on one branch does not bring the character back on the other", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-02\nrevived-in: chapter-03");
    chapter(root, 1, { links: [2] });
    chapter(root, 2, { links: [3, 4], cast: ["jonas-reed"] });
    chapter(root, 3, { links: [5], cast: ["jonas-reed"] });
    chapter(root, 4, { links: [5] });
    chapter(root, 5, { cast: ["jonas-reed"] });
    const messages = codes(checkProjectContinuity(root), "posthumous-appearance");
    // Chapter 5 is reached through chapter 4 too, where Jonas is still dead.
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("chapter-05");
  });

  test("chapters compare along the choices, not by number", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-03");
    chapter(root, 1, { links: [3] });
    chapter(root, 2, { cast: ["jonas-reed"] });
    chapter(root, 3, { links: [2], cast: ["jonas-reed"] });
    const messages = codes(checkProjectContinuity(root), "posthumous-appearance");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("chapter-02");
  });

  test("dates still order two chapters on one path", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-02");
    chapter(root, 1, { links: [2] });
    chapter(root, 2, { links: [3, 4], cast: ["jonas-reed"], extra: "date: 2020-05-01\n" });
    chapter(root, 3, { cast: ["jonas-reed"], extra: "date: 2019-01-01\n" });
    chapter(root, 4, { cast: ["jonas-reed"], extra: "date: 2020-06-01\n" });
    const messages = codes(checkProjectContinuity(root), "posthumous-appearance");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("chapter-04");
  });

  test("a flash-forward can show a revival read later on the same path (#1055)", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-01\nrevived-in: chapter-03");
    chapter(root, 1, { links: [2], extra: "date: 2020-01-01\n" });
    chapter(root, 2, { links: [3], cast: ["jonas-reed"], extra: "date: 2030-01-01\n" });
    chapter(root, 3, { extra: "date: 2021-01-01\n" });
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toEqual([]);
  });

  test("a flash-forward needs a revival on every continuation, including closed loops", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-01\nrevived-in: chapter-03");
    chapter(root, 1, { links: [2], extra: "date: 2020-01-01\n" });
    chapter(root, 2, { links: [3, 4], cast: ["jonas-reed"], extra: "date: 2030-01-01\n" });
    chapter(root, 3, { extra: "date: 2021-01-01\n" });
    for (const links of [[], [4], [4, 3]]) {
      chapter(root, 4, { links });
      expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toHaveLength(links.includes(3) ? 0 : 1);
    }
  });

  test("an unreachable loop cannot reorder a rejoin before a lower-numbered exit", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-06\nrevived-in: chapter-08");
    chapter(root, 1, { links: [3, 4] });
    chapter(root, 2, { cast: ["jonas-reed"], extra: "date: 2025-01-01\n" });
    chapter(root, 3, { links: [6], extra: "date: 2030-01-01\n" });
    chapter(root, 4, { links: [8], extra: "date: 2020-01-01\n" });
    chapter(root, 6, { links: [8], extra: "date: 2019-01-01\n" });
    chapter(root, 8, { links: [2] });
    chapter(root, 9, { links: [10, 8] });
    chapter(root, 10, { links: [9] });
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toHaveLength(1);
    const { readingRank } = chapterChronology(scanProject(root));
    expect(readingRank.get(id(8))).toBeLessThan(readingRank.get(id(2)));
  });

  test("a revival shown before the death still counts unless a path skips it", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-03\nrevived-in: chapter-02");
    chapter(root, 1, { links: [2] });
    chapter(root, 2, { links: [3], extra: "date: 2021-01-01\n" });
    chapter(root, 3, { links: [4], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { cast: ["jonas-reed"], extra: "date: 2030-01-01\n" });
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toEqual([]);
    chapter(root, 1, { links: [2, 3] });
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toHaveLength(1);
  });

  test("an undated rejoin can precede a dated chapter on just one path", () => {
    const root = diamond();
    chapter(root, 2, { links: [4], extra: "date: 2030-01-01\n" });
    chapter(root, 3, { links: [4], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { links: [5] });
    chapter(root, 5, { cast: ["jonas-reed"], extra: "date: 2025-01-01\n" });
    character(root, "jonas-reed", "died-in: chapter-03\nrevived-in: chapter-04");
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toEqual([]);
    character(root, "jonas-reed", "died-in: chapter-04");
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toHaveLength(1);
    character(root, "mara-finn", "progressions:\n  - from: chapter-04\n    field: status\n    value: missing");
    setState(root, 5, { "knowledge-state": "  - character: mara-finn\n    knows: The bridge fell\n    learned-in: chapter-04" });
    expect(knowledgeAtChapter(root, "mara-finn", id(5))).toHaveLength(1);
    expect(entityStateAtChapter(root, "character", "mara-finn", id(5)).state.status).toBe("missing");
    const chronology = chapterChronology(scanProject(root));
    expect(chronology.after(id(4), id(5))).toBe(true);
    expect(chronology.after(id(5), id(4))).toBe(true);
    // Only the branch dated 2030 visits the death before the rejoin.
    chapter(root, 2, { links: [6], extra: "date: 2030-01-01\n" });
    chapter(root, 6, { links: [4], extra: "date: 2019-01-01\n" });
    character(root, "jonas-reed", "died-in: chapter-06\nrevived-in: chapter-04");
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toHaveLength(1);
  });

  test("a separate ending cannot reorder a recovery or a progression (#1056)", () => {
    const root = project();
    brassKey(root);
    character(root, "mara-finn", `progressions:
  - from: chapter-03
    field: status
    value: missing
  - from: chapter-04
    field: status
    value: alive`);
    chapter(root, 1, { links: [2, 3] });
    chapter(root, 3, { links: [4] });
    chapter(root, 4, { links: [5], extra: "date: 2020-01-01\n" });
    chapter(root, 5, { extra: "mentions: [brass-key]\n" });
    setState(root, 5, { "object-state": `  - artifact: brass-key
    status: lost
    since: chapter-03
  - artifact: brass-key
    status: active
    since: chapter-04` });
    for (const extra of ["", "date: 2030-01-01\n"]) {
      chapter(root, 2, { extra });
      expect(codes(checkProjectContinuity(root), "gone-artifact-mentioned")).toEqual([]);
      const { changes } = entityStateAtChapter(root, "character", "mara-finn", "chapter-05");
      expect(changes.map((change) => change.from)).toEqual(["chapter-03", "chapter-04"]);
    }
  });

  test("a flashback precedes an undated death and fact on its path (#1064)", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-02");
    chapter(root, 1, { links: [2], extra: "date: 2020-01-01\n" });
    chapter(root, 2, { links: [3] });
    chapter(root, 3, { links: [4], cast: ["jonas-reed"], extra: "date: 2010-01-01\n" });
    chapter(root, 4);
    setState(root, 4, { "knowledge-state": "  - character: mara-finn\n    knows: Jonas is dead\n    learned-in: chapter-02" });
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toEqual([]);
    expect(knowledgeAtChapter(root, "mara-finn", id(3))).toEqual([]);
    expect(knowledgeAtChapter(root, "mara-finn", id(4))).toHaveLength(1);
    const chronology = chapterChronology(scanProject(root));
    expect(chronology.order).toEqual(chronology.linear.order);
    for (const left of chronology.order) {
      for (const right of chronology.order) {
        expect(chronology.after(left, right)).toBe(chronology.compare(left, right) > 0);
      }
    }
  });

  test("a clue paid off on a sibling branch with a lower number is not out of order (#700)", () => {
    const root = diamond();
    writeMarkdown(path.join(root, "continuity", "clues", "lamp-oil.md"), "title: Lamp oil\nstatus: paid-off\nplanted: chapter-03\npayoff: chapter-02", "# Lamp oil\n");
    writeMarkdown(path.join(root, "continuity", "promises", "sealed-letter.md"), "title: Sealed letter\nstatus: paid-off\nplanted: chapter-03\npayoff: chapter-02", "# Sealed letter\n");
    const first = checkProjectContinuity(root);
    expect(codes(first, "clue-payoff-before-plant")).toEqual([]);
    expect(codes(first, "promise-payoff-before-plant")).toEqual([]);

    // Chapter 2 lies on a path through chapter 4, so a payoff in 2 for a
    // setup in 4 is still read before it.
    writeMarkdown(path.join(root, "continuity", "clues", "lamp-oil.md"), "title: Lamp oil\nstatus: paid-off\nplanted: chapter-04\npayoff: chapter-02", "# Lamp oil\n");
    const messages = codes(checkProjectContinuity(root), "clue-payoff-before-plant");
    expect(messages).toEqual(["continuity/clues/lamp-oil.md pays off in chapter-02 before it is planted in chapter-04"]);
  });

  test("chapters in one loop fall back to number order", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-02");
    chapter(root, 1, { links: [2], cast: ["jonas-reed"] });
    chapter(root, 2, { links: [1, 3], cast: ["jonas-reed"] });
    chapter(root, 3, { cast: ["jonas-reed"] });
    const messages = codes(checkProjectContinuity(root), "posthumous-appearance");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("chapter-03");
  });

  test("a death and a fact after a hub survive skipping its optional side loop", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-04");
    chapter(root, 1, { links: [2], extra: "date: 2020-01-01\n" });
    chapter(root, 2, { links: [3, 4] });
    chapter(root, 3, { links: [2, 6], extra: "date: 2030-01-01\n" });
    chapter(root, 4, { links: [5] });
    chapter(root, 5, { cast: ["jonas-reed"], extra: "date: 2025-01-01\n" });
    chapter(root, 6, { links: [5] });
    setState(root, 6, { "knowledge-state": "  - character: mara-finn\n    knows: Jonas is dead\n    learned-in: chapter-04" });

    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toHaveLength(1);
    expect(knowledgeAtChapter(root, "mara-finn", id(5)).map((entry) => entry.knows)).toEqual(["Jonas is dead"]);
    const chronology = chapterChronology(scanProject(root));
    // Exit 4 can follow either 2020 or 2030. Exit 6 requires visiting 2030.
    expect(chronology.after(id(5), id(4))).toBe(true);
    expect(chronology.after(id(4), id(5))).toBe(true);
    expect(chronology.after(id(5), id(6))).toBe(false);
  });

  test("a lower-numbered exit inherits the loop date without moving its entrance", () => {
    const root = project();
    chapter(root, 1, { links: [3] });
    chapter(root, 2, { links: [5] });
    chapter(root, 3, { links: [4] });
    chapter(root, 4, { links: [3, 2], extra: "date: 2030-01-01\n" });
    chapter(root, 5, { extra: "date: 2020-01-01\n" });
    const chronology = chapterChronology(scanProject(root));
    expect(chronology.after(id(4), id(3))).toBe(true);
    expect(chronology.after(id(5), id(3))).toBe(true);
    expect(chronology.after(id(2), id(5))).toBe(true);
    expect(chronology.after(id(2), id(4))).toBe(true);
    expect(chronology.compare(id(2), id(4))).toBeGreaterThan(0);
    chapter(root, 5);
    character(root, "mara-finn", `progressions:
  - from: chapter-04
    field: status
    value: missing
  - from: chapter-02
    field: status
    value: alive`);
    expect(entityStateAtChapter(root, "character", "mara-finn", id(5)).state.status).toBe("alive");
  });

  test("a linear book keeps reading every chapter as one path", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-02");
    chapter(root, 1, { cast: ["jonas-reed"] });
    chapter(root, 2, { cast: ["jonas-reed"] });
    chapter(root, 3, { cast: ["jonas-reed"] });
    expect(codes(checkProjectContinuity(root), "posthumous-appearance")).toHaveLength(1);
    expect(chapterChronology(scanProject(root)).branching).toBe(false);
  });

  test("a fact learned on one branch is unknown on its sibling", () => {
    const root = diamond();
    setState(root, 4, {
      "knowledge-state": `  - character: mara-finn
    knows: The bridge is out
    learned-in: chapter-02
`
    });
    expect(knowledgeAtChapter(root, "mara-finn", "chapter-02").map((entry) => entry.knows)).toEqual(["The bridge is out"]);
    expect(knowledgeAtChapter(root, "mara-finn", "chapter-03")).toEqual([]);
    expect(knowledgeAtChapter(root, "mara-finn", "chapter-04")).toEqual([{ knows: "The bridge is out", learnedIn: "chapter-02", audience: "reader" }]);
  });

  test("a character dead on one branch can learn on the other", () => {
    const root = diamond();
    chapter(root, 3, { links: [4], cast: ["jonas-reed", "mara-finn"] });
    setState(root, 3, {
      "knowledge-state": `  - character: jonas-reed
    knows: The bridge is out
    learned-in: chapter-03
`
    });
    expect(codes(checkProjectContinuity(root), "posthumous-learning")).toEqual([]);
  });

  test("a scene knowledge change needs an entry learned on its own path", () => {
    const root = diamond();
    writeMarkdown(path.join(root, "scenes", "chapter-03-scene-01.md"), `
title: The bank
chapter: chapter-03
scene: 1
pov: mara-finn
characters:
  - mara-finn
state-changes:
  - character: mara-finn
    knowledge: The bridge is out
`, "# The bank\n");
    setState(root, 4, {
      "knowledge-state": `  - character: mara-finn
    knows: The bridge is out
    learned-in: chapter-02
`
    });
    expect(codes(checkProjectContinuity(root), "knowledge-not-recorded")).toHaveLength(1);
  });

  test("progressions apply only on the paths through their chapter", () => {
    const root = diamond();
    character(root, "mara-finn", "progressions:\n  - from: chapter-02\n    field: location\n    value: the-bridge");
    expect(entityStateAtChapter(root, "character", "mara-finn", "chapter-03").state.location).toBeUndefined();
    expect(entityStateAtChapter(root, "character", "mara-finn", "chapter-04").state.location).toBe("the-bridge");
  });

  test("story context leaves out a sibling branch's scenes and deaths", () => {
    const root = diamond();
    writeMarkdown(path.join(root, "scenes", "chapter-02-scene-01.md"), `
title: The fight on the bridge
chapter: chapter-02
scene: 1
pov: mara-finn
characters:
  - mara-finn
`, "# The fight\n");
    const scanned = scanProject(root);
    const items = (target) => JSON.stringify(buildContext(scanned, target, () => "", { budget: 100000 }));
    expect(items("chapter-03")).not.toContain("The fight on the bridge");
    expect(items("chapter-04")).toContain("The fight on the bridge");
    expect(items("chapter-03")).not.toContain("died in chapter-02");
  });

  test("story context shows continuity/state.md only on a path from current-chapter", () => {
    const root = diamond();
    setState(root, 2, {
      "character-state": `  - character: mara-finn
    location: the-bridge
`
    });
    const scanned = scanProject(root);
    const state = (target) => buildContext(scanned, target, () => "", { budget: 100000 }).sections
      .find((section) => section.id === "pov").items
      .find((entry) => entry.id === "state:mara-finn");
    // Chapter 3 is the sibling branch: no reader goes from 2 to 3.
    expect(state("chapter-03").text).not.toContain("the-bridge");
    expect(state("chapter-03").text).toContain("describes chapter 2 (chapter-02), on a branch no path of choices leads from to chapter-03");
    // Chapter 4 follows chapter 2 on the fight path.
    expect(state("chapter-04").text).toContain("As of chapter 2: location the-bridge");
    expect(state("chapter-04").text).not.toContain("left out");
  });

  test("story context follows the choices, not the numbers, for continuity/state.md", () => {
    const root = project();
    character(root, "mara-finn");
    chapter(root, 1, { links: [3] });
    chapter(root, 2, {});
    chapter(root, 3, { links: [2] });
    setState(root, 3, {
      "character-state": `  - character: mara-finn
    location: the-bridge
`
    });
    const scanned = scanProject(root);
    const text = (target) => JSON.stringify(buildContext(scanned, target, () => "", { budget: 100000 }));
    // Chapter 3 is read before chapter 2.
    expect(text("chapter-02")).toContain("As of chapter 3: location the-bridge");
    // Chapter 3 is later on the same path as chapter 1: left out, as in a
    // linear book, with no branch note.
    expect(text("chapter-01")).not.toContain("the-bridge");
    expect(text("chapter-01")).not.toContain("left out");
    expect(text("chapter-03")).not.toContain("the-bridge");
  });

  test("story context keeps a current-chapter that names no chapter", () => {
    const root = diamond();
    setState(root, 0, {
      "character-state": `  - character: mara-finn
    location: the-bridge
`
    });
    const scanned = scanProject(root);
    expect(JSON.stringify(buildContext(scanned, "chapter-03", () => "", { budget: 100000 }))).toContain("As of chapter 0: location the-bridge");
  });

  test("an object left in different states by the branches is reported once", () => {
    const root = diamond();
    writeMarkdown(path.join(root, "worldbuilding", "artifacts", "brass-key.md"), `
name: Brass Key
type: tool
status: active
`, "# Key\n");
    for (const [number, owner] of [[2, "mara-finn"], [3, "jonas-reed"]]) {
      writeMarkdown(path.join(root, "scenes", `${id(number)}-scene-01.md`), `
title: Scene ${number}
chapter: ${id(number)}
scene: 1
pov: mara-finn
characters:
  - mara-finn
state-changes:
  - target: brass-key
    owner: ${owner}
`, "# Scene\n");
    }
    setState(root, 4, {
      "object-state": `  - artifact: brass-key
    owner: mara-finn
`
    });
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-differs-by-path")).toHaveLength(1);
    expect(codes(result, "state-object-drift")).toEqual([]);

    // At chapter 3 only the flight path counts, and the snapshot is wrong.
    fs.writeFileSync(path.join(root, "continuity", "state.md"), fs.readFileSync(path.join(root, "continuity", "state.md"), "utf8").replace("current-chapter: 4", "current-chapter: 3"));
    const atThree = checkProjectContinuity(root);
    expect(codes(atThree, "state-differs-by-path")).toEqual([]);
    expect(codes(atThree, "state-object-drift")).toHaveLength(1);
  });

  test("a chapter no path reaches compares by number", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", "died-in: chapter-02");
    chapter(root, 1, { links: [2] });
    chapter(root, 2, { cast: ["jonas-reed"] });
    chapter(root, 3, { cast: ["jonas-reed"] });
    setState(root, 3, {
      "knowledge-state": `  - character: mara-finn
    knows: The bridge is out
    learned-in: chapter-02
`
    });
    const messages = codes(checkProjectContinuity(root), "posthumous-appearance");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("chapter-03");
    expect(knowledgeAtChapter(root, "mara-finn", "chapter-03").map((entry) => entry.audience)).toEqual(["reader"]);
  });

  test("branches that disagree about an unrecorded object report it as unrecorded", () => {
    const root = diamond();
    writeMarkdown(path.join(root, "worldbuilding", "artifacts", "brass-key.md"), `
name: Brass Key
type: tool
status: active
`, "# Key\n");
    for (const [number, owner] of [[2, "mara-finn"], [3, "jonas-reed"]]) {
      writeMarkdown(path.join(root, "scenes", `${id(number)}-scene-01.md`), `
title: Scene ${number}
chapter: ${id(number)}
scene: 1
pov: mara-finn
characters:
  - mara-finn
state-changes:
  - target: brass-key
    owner: ${owner}
`, "# Scene\n");
    }
    setState(root, 4, {});
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-differs-by-path")).toEqual([]);
    expect(codes(result, "object-not-recorded")).toHaveLength(1);
  });

  test("one fact learned on two separate branches takes one entry per branch", () => {
    const root = diamond();
    for (const number of [2, 3]) {
      scene(root, number, "  - character: mara-finn\n    fact: bridge-out\n    knowledge: The bridge is out");
    }
    const entries = (chapters) => chapters.map((number) => `  - character: mara-finn
    fact: bridge-out
    knows: The bridge is out
    learned-in: ${id(number)}
`).join("");
    setState(root, 4, { "knowledge-state": entries([2, 3]) });
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-duplicate-fact")).toEqual([]);
    expect(codes(result, "knowledge-not-recorded")).toEqual([]);

    // On one path, the second entry is still a repeat.
    const again = diamond();
    setState(again, 4, { "knowledge-state": entries([2, 4]) });
    expect(codes(checkProjectContinuity(again), "state-duplicate-fact")).toHaveLength(1);
  });

  test("object drift ignores sibling entries in either file order (#1067)", () => {
    const two = "  - artifact: brass-key\n    owner: mara-finn\n    since: chapter-02\n";
    const three = "  - artifact: brass-key\n    owner: jonas-reed\n    since: chapter-03\n";
    for (const entries of [two + three, three + two, three]) {
      const root = diamond();
      brassKey(root);
      scene(root, 2, "  - target: brass-key\n    owner: mara-finn");
      scene(root, 3, "  - target: brass-key\n    owner: jonas-reed");
      setState(root, 2, { "object-state": entries });
      const result = checkProjectContinuity(root);
      expect(codes(result, "state-object-drift")).toEqual([]);
      expect(codes(result, "object-not-recorded")).toEqual(entries === three
        ? [expect.stringContaining("no object-state entry for brass-key on this path")]
        : []);
    }
  });

  for (const [label, current, since, stale] of [
    ["after a fork", 1, 2, false],
    ["at a rejoin", 2, 4, false],
    ["after a stale record", 2, 4, true]
  ]) {
    test(`a newer object record ${label} counts beyond current-chapter`, () => {
      const root = diamond();
      brassKey(root);
      scene(root, current, "  - target: brass-key\n    owner: mara-finn");
      const record = "  - artifact: brass-key\n    owner: jonas-reed\n";
      setState(root, current, {
        "object-state": record + `    since: ${id(since)}\n` + (stale ? record : "")
      });
      const result = checkProjectContinuity(root);
      expect(codes(result, "object-not-recorded")).toEqual([]);
      expect(codes(result, "state-object-drift")).toEqual([]);
    });
  }

  test("a downstream flashback counts as a record but cannot settle a later change", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 2, { links: [4], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { extra: "date: 2005-01-05\n" });
    scene(root, 2, "  - target: brass-key\n    owner: mara-finn");
    setState(root, 2, { "object-state": "  - artifact: brass-key\n    owner: jonas-reed\n    since: chapter-04\n" });
    const result = checkProjectContinuity(root);
    expect(codes(result, "object-not-recorded")).toEqual([]);
    expect(codes(result, "state-object-drift")).toHaveLength(1);
  });

  test("an earlier-dated reunion cannot overwrite a later change on every path", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 1, { links: [2, 3], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { extra: "date: 2005-01-05\n" });
    scene(root, 1, "  - target: brass-key\n    owner: jonas-reed");
    scene(root, 4, "  - target: brass-key\n    owner: mara-finn");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n" });
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-object-drift")).toHaveLength(1);
    expect(codes(result, "state-differs-by-path")).toEqual([]);
  });

  test("an earlier-dated reunion still sets the owner on a path without a later change", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 2, { links: [4], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { extra: "date: 2005-01-05\n" });
    scene(root, 2, "  - target: brass-key\n    owner: jonas-reed");
    scene(root, 4, "  - target: brass-key\n    owner: mara-finn");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n" });
    expect(codes(checkProjectContinuity(root), "state-differs-by-path")).toHaveLength(1);
  });

  test("an undated change between dated chapters survives a flashback", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 1, { links: [2, 3], extra: "date: 2020-01-01\n" });
    chapter(root, 2, { links: [4] });
    chapter(root, 3);
    chapter(root, 4, { extra: "date: 2005-01-05\n" });
    for (const number of [1, 2, 4]) {
      scene(root, number, "  - target: brass-key\n    owner: jonas-reed");
    }
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n" });
    expect(codes(checkProjectContinuity(root), "state-object-drift")[0]).toContain("chapter-02-scene-01");
  });

  test("returning through a loop resets the owner before the exit", () => {
    for (const first of [2, 3]) {
      const root = diamond();
      brassKey(root);
      chapter(root, 1, { links: [first] });
      chapter(root, 2, { links: [3, 4] });
      chapter(root, 3, { links: [2] });
      scene(root, 2, "  - target: brass-key\n    owner: mara-finn");
      scene(root, 3, "  - target: brass-key\n    owner: jonas-reed");
      setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n" });
      const result = checkProjectContinuity(root);
      expect(codes(result, "state-object-drift")).toEqual([]);
      expect(codes(result, "state-differs-by-path")).toEqual([]);
    }
  });

  test("matching owners on different paths still expose a stale entry on one path", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 2, { links: [4], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { extra: "date: 2005-01-05\n" });
    for (const number of [2, 4]) {
      scene(root, number, "  - target: brass-key\n    owner: jonas-reed");
    }
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n    since: chapter-02\n" });
    expect(codes(checkProjectContinuity(root), "state-object-drift")[0]).toContain("chapter-02-scene-01");
  });

  test("dates on a separate ending cannot move an undated change past the exit", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 2, { extra: "date: 2030-06-01\n" });
    chapter(root, 4, { extra: "date: 2030-03-01\n" });
    scene(root, 3, "  - target: brass-key\n    owner: mara-finn");
    scene(root, 4, "  - target: brass-key\n    owner: jonas-reed");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n" });
    expect(codes(checkProjectContinuity(root), "state-object-drift")[0]).toContain("chapter-04-scene-01");
  });

  test("a lower-numbered exit still changes the owner after a loop", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 1, { links: [3] });
    chapter(root, 2);
    chapter(root, 4, { links: [3, 2] });
    scene(root, 3, "  - target: brass-key\n    owner: mara-finn");
    scene(root, 2, "  - target: brass-key\n    owner: jonas-reed");
    setState(root, 2, { "object-state": "  - artifact: brass-key\n    owner: jonas-reed\n" });
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-object-drift")).toEqual([]);
    expect(codes(result, "state-differs-by-path")).toEqual([]);
  });

  test("an undated change inherits the opening date only on paths that visit it", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 1, { links: [2, 3], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { extra: "date: 2005-01-05\n" });
    scene(root, 2, "  - target: brass-key\n    owner: jonas-reed");
    scene(root, 4, "  - target: brass-key\n    owner: mara-finn");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: jonas-reed\n" });
    expect(codes(checkProjectContinuity(root), "state-differs-by-path")).toHaveLength(1);
    scene(root, 3, "  - target: brass-key\n    owner: jonas-reed");
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-differs-by-path")).toEqual([]);
    expect(codes(result, "state-object-drift")).toEqual([]);
  });

  test("a dated entry cannot settle a change that inherits a later day", () => {
    const root = diamond();
    brassKey(root);
    chapter(root, 1, { links: [2, 3], extra: "date: 2020-01-01\n" });
    chapter(root, 4, { extra: "date: 2005-01-05\n" });
    for (const number of [2, 3]) {
      scene(root, number, "  - target: brass-key\n    owner: jonas-reed");
    }
    scene(root, 4, "  - target: brass-key\n    owner: mara-finn");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n    since: chapter-04\n" });
    expect(codes(checkProjectContinuity(root), "state-object-drift")).toHaveLength(1);
    chapter(root, 4, { extra: "date: 2020-01-02\n" });
    expect(codes(checkProjectContinuity(root), "state-object-drift")).toEqual([]);
  });

  test("a flashback entry cannot displace a later owner in either history order", () => {
    for (const reverse of [false, true]) {
      const root = diamond();
      brassKey(root);
      chapter(root, 1, { links: [2, 3], extra: "date: 2020-01-01\n" });
      chapter(root, 4, { extra: "date: 2005-01-05\n" });
      for (const number of [2, 3]) {
        scene(root, number, "  - target: brass-key\n    owner: jonas-reed");
      }
      scene(root, 4, "  - target: brass-key\n    owner: mara-finn");
      const history = [
        "  - artifact: brass-key\n    owner: jonas-reed\n    since: chapter-02\n",
        "  - artifact: brass-key\n    owner: mara-finn\n    since: chapter-04\n"
      ];
      setState(root, 4, { "object-state": (reverse ? history.reverse() : history).join("") });
      const result = checkProjectContinuity(root);
      expect(codes(result, "state-object-drift")).toEqual([]);
      expect(codes(result, "state-differs-by-path")).toEqual([]);
    }
  });

  test("a superseded sibling entry stays superseded in every history order", () => {
    for (const order of [[2, 4, 5], [2, 5, 4], [4, 2, 5], [4, 5, 2], [5, 2, 4], [5, 4, 2]]) {
      const root = diamond();
      brassKey(root);
      chapter(root, 2, { links: [5] });
      chapter(root, 3, { links: [4], extra: "date: 2020-01-01\n" });
      chapter(root, 4, { links: [5] });
      chapter(root, 5, { extra: "date: 2005-01-05\n" });
      const history = order.map((number) => {
        const owner = number === 2 ? "mara-finn" : "jonas-reed";
        scene(root, number, "  - target: brass-key\n    owner: " + owner);
        return "  - artifact: brass-key\n    owner: " + owner + "\n    since: " + id(number) + "\n";
      });
      setState(root, 5, { "object-state": history.join("") });
      const result = checkProjectContinuity(root);
      expect(codes(result, "state-object-drift")).toEqual([]);
      expect(codes(result, "state-differs-by-path")).toEqual([]);
    }
  });

  test("a change made before the split still holds on the branch that keeps it", () => {
    const root = diamond();
    brassKey(root);
    scene(root, 1, "  - target: brass-key\n    owner: mara-finn");
    scene(root, 2, "  - target: brass-key\n    owner: jonas-reed");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: jonas-reed\n" });
    expect(codes(checkProjectContinuity(root), "state-differs-by-path")).toHaveLength(1);
  });

  test("an object-state entry from where the branches rejoin settles the difference", () => {
    const root = diamond();
    brassKey(root);
    scene(root, 2, "  - target: brass-key\n    owner: mara-finn");
    scene(root, 3, "  - target: brass-key\n    owner: jonas-reed");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: jonas-reed\n    since: chapter-04\n" });
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-differs-by-path")).toEqual([]);
    expect(codes(result, "state-object-drift")).toEqual([]);
  });

  test("progressions apply in path order when the path runs against chapter numbers", () => {
    const root = project();
    character(root, "mara-finn", `progressions:
  - from: chapter-02
    field: location
    value: the-ford
  - from: chapter-03
    field: location
    value: the-bank
  - from: chapter-05
    field: location
    value: the-mill`);
    chapter(root, 1, { links: [5, 3] });
    chapter(root, 2, { links: [4] });
    chapter(root, 3, { links: [4] });
    chapter(root, 4);
    chapter(root, 5, { links: [2] });
    expect(entityStateAtChapter(root, "character", "mara-finn", "chapter-02").state.location).toBe("the-ford");
    expect(entityStateAtChapter(root, "character", "mara-finn", "chapter-03").state.location).toBe("the-bank");
    expect(entityStateAtChapter(root, "character", "mara-finn", "chapter-04").state.location).toBe("the-ford");
  });

  test("a revival on another branch does not excuse a status change while dead", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed", `died-in: chapter-02
revived-in: chapter-03
progressions:
  - from: chapter-02
    field: status
    value: deceased
  - from: chapter-03
    field: status
    value: alive
  - from: chapter-04
    field: status
    value: missing`);
    chapter(root, 1, { links: [2] });
    chapter(root, 2, { links: [3, 4], cast: ["jonas-reed"] });
    chapter(root, 3, { cast: ["jonas-reed"] });
    chapter(root, 4);
    const messages = codes(checkProjectContinuity(root), "progression-death-conflict");
    expect(messages.some((message) => message.includes("from chapter-04"))).toBe(true);
  });

  test("dated progressions on one path apply in story time", () => {
    const root = project();
    character(root, "mara-finn", `progressions:
  - from: chapter-03
    field: location
    value: the-ford
  - from: chapter-02
    field: location
    value: the-mill`);
    chapter(root, 1, { links: [2] });
    chapter(root, 2, { links: [3], extra: "date: 2020-05-01\n" });
    chapter(root, 3, { links: [4], extra: "date: 2019-01-01\n" });
    chapter(root, 4, { extra: "date: 2021-01-01\n" });
    expect(entityStateAtChapter(root, "character", "mara-finn", "chapter-04").state.location).toBe("the-mill");
  });

  test("an object change in a chapter no path reaches is superseded in number order", () => {
    const root = project();
    character(root, "mara-finn");
    character(root, "jonas-reed");
    brassKey(root);
    chapter(root, 1, { links: [3] });
    chapter(root, 2);
    chapter(root, 3, { links: [4] });
    chapter(root, 4);
    scene(root, 2, "  - target: brass-key\n    owner: jonas-reed");
    scene(root, 3, "  - target: brass-key\n    owner: mara-finn");
    setState(root, 4, { "object-state": "  - artifact: brass-key\n    owner: mara-finn\n" });
    const result = checkProjectContinuity(root);
    expect(codes(result, "state-object-drift")).toEqual([]);
    expect(codes(result, "state-differs-by-path")).toEqual([]);
  });

  test("the whole-book lifeline reads the reading order", () => {
    const root = diamond();
    const scanned = scanProject(root);
    const jonas = scanned.characters.find((entry) => entry.id === "jonas-reed");
    const lifeline = characterLifeline(jonas, chapterChronology(scanned));
    expect(lifeline.deadAtEnd).toBe(true);
    expect(lifeline.events).toEqual([{ type: "death", chapter: "chapter-02", source: "died-in" }]);
  });

  test("a second death read after the revival, though numbered before it", () => {
    // The path is 01, 04, 02: Jonas dies in 01, comes back in 04, and dies
    // again in 02, so deceased is right at the end and died-in stays on 01.
    const root = project();
    character(root, "mara-finn");
    writeMarkdown(path.join(root, "characters", "jonas-reed.md"), `
name: jonas-reed
role: supporting
status: deceased
died-in: chapter-01
revived-in: chapter-04
progressions:
  - from: chapter-02
    field: status
    value: deceased
`, "# jonas-reed\n");
    chapter(root, 1, { links: [4] });
    chapter(root, 4, { links: [2] });
    chapter(root, 2, { links: [3] });
    chapter(root, 3, { cast: ["jonas-reed"] });
    const scanned = scanProject(root);
    const jonas = scanned.characters.find((entry) => entry.id === "jonas-reed");
    expect(characterLifeline(jonas, chapterChronology(scanned)).events.map((event) => `${event.type} ${event.chapter}`)).toEqual(["death chapter-01", "revival chapter-04", "death chapter-02"]);
    const result = checkProjectContinuity(root);
    expect(codes(result, "revival-status-mismatch")).toEqual([]);
    expect(codes(result, "progression-deceased-in-cast")).toHaveLength(1);
    expect(validateProject(root).warnings.filter((warning) => warning.code === "deceased-without-died-in")).toEqual([]);
  });
});
