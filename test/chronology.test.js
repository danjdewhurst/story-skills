import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chapterChronology, deathWindow, orderedChronology, renumberedChronology } from "../src/chronology.js";
import { checkContinuity } from "../src/continuity.js";
import { characterLifeline } from "../src/deaths.js";
import { entityStateAt, happensAfter, sortProgressions, validateProgressions } from "../src/progressions.js";
import {
  checkProjectContinuity,
  diagramProject,
  entityStateAtChapter,
  knowledgeAtChapter,
  moveEntity,
  scanProject,
  validateProject
} from "../src/story.js";
import { REPEATS_LINUX_CI, makeTempDir, messages, writeMarkdown } from "./helpers.js";

const repoRoot = path.resolve(import.meta.dir, "..");
const id = (number) => `chapter-${String(number).padStart(2, "0")}`;

// The chronology of a book with written chapters `numbers`. `days` maps a
// chapter number to its day in January 2024, and `choices` maps a chapter
// number to the chapter numbers its choices lead to (a branching book).
function chronologyOf(numbers, days = {}, choices = {}) {
  const chapters = numbers.map((number) => ({
    id: id(number),
    number,
    file: `/book/chapters/${id(number)}.md`,
    status: "draft",
    date: days[number] === undefined ? "" : `2024-01-${String(days[number]).padStart(2, "0")}`,
    choices: choices[number]?.map((to) => ({ text: `To ${to}`, to: id(to) }))
  }));
  return chapterChronology({ root: "/book", chapters, scenes: [], calendar: null });
}

test("loop exits use the earliest route from any entrance, including intervening dates", () => {
  // Enter at 4 on day 30 or at 5 on day 20. From 5, reaching 4 requires
  // passing through day 24, so the earliest date at exit 7 is day 24.
  const book = chronologyOf(
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
    { 2: 30, 3: 20, 6: 24, 8: 23, 9: 25 },
    { 1: [2, 3], 2: [4], 3: [5], 4: [5, 7], 5: [6], 6: [4], 7: [8, 9] }
  );
  expect(book.after(id(8), id(7))).toBe(false);
  expect(book.after(id(9), id(7))).toBe(true);
  expect(book.after(id(7), id(9))).toBe(true);
});

test("an undated flash-forward needs a timely recovery on every ending", () => {
  const choices = { 1: [2, 3], 2: [7], 7: [4], 3: [4], 4: [5, 6] };
  for (const day of [15, 25]) {
    const book = chronologyOf([1, 2, 3, 4, 5, 6, 7], { 2: 1, 7: 20, 3: 30, 5: 10, 6: day }, choices);
    // If every route passes through 5, its day 10 recovery is enough.
    const shared = chronologyOf([1, 2, 3, 4, 5, 6, 7], { 2: 1, 7: 20, 3: 30, 5: 10, 6: day }, { ...choices, 4: [5], 5: [6] });
    expect(shared.deadOnPath(id(4), id(2), new Set([id(5), id(6)]))).toBe(false);
    // Chapter 4 inherits day 20 on the path through the loss in 2.
    expect(book.deadOnPath(id(4), id(2), new Set([id(5), id(6)]))).toBe(day === 25);
  }
});

for (const split of [false, true]) {
  test(`death windows at a rejoin agree with reading each path separately (split again: ${split})`, () => {
    const numbers = [1, 2, 3, 4, 5, 6, 7];
    const choices = { 1: [2, 3, 4], 2: [4], 3: [4], 4: [5], ...(split ? { 5: [6, 7] } : { 5: [6], 6: [7] }) };
    const endings = split ? [[6], [7]] : [[6, 7]];
    for (const days of [{ 2: 30, 3: 10, 5: 20, 6: 25, 7: 15 }, { 2: 10, 3: 30, 6: 15, 7: 20 }]) {
      const book = chronologyOf(numbers, days, choices);
      const paths = [[2], [3], []].flatMap((branch) => endings.map((end) => chronologyOf([1, ...branch, 4, 5, ...end], days)));
      for (const diedIn of book.order) {
        for (const revivedIn of book.order) {
          if (!book.after(revivedIn, diedIn)) {
            continue;
          }
          const character = { diedIn, revivedIn };
          const window = deathWindow(character, book);
          for (const chapter of book.order) {
            const expected = paths.some((path) => path.numbers.has(chapter) && deathWindow(character, path)?.deadIn(chapter));
            expect(window.deadIn(chapter)).toBe(expected);
          }
        }
      }
    }
  });
}

function permutations(list) {
  if (list.length <= 1) {
    return [list];
  }
  return list.flatMap((first, index) => permutations([...list.slice(0, index), ...list.slice(index + 1)]).map((rest) => [first, ...rest]));
}

// A seeded generator (mulberry32), so a failing book can be rebuilt.
function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// A random book of up to ten chapter numbers: each is written or planned
// (an id with no file), and each written one is dated on one of four days,
// so dates often disagree with numbers, or not dated. With `branching`, some
// chapters get choices, loops included.
function randomBook(random, branching) {
  const numbers = [];
  const planned = [];
  for (let number = 1; number <= 10; number += 1) {
    (random() < 0.6 || (number === 10 && numbers.length === 0) ? numbers : planned).push(number);
  }
  const days = {};
  const choices = {};
  for (const number of numbers) {
    if (random() < 0.5) {
      days[number] = 1 + Math.floor(random() * 4);
    }
    if (branching && (random() < 0.5 || number === numbers[0])) {
      choices[number] = [numbers[Math.floor(random() * numbers.length)], numbers[Math.floor(random() * numbers.length)]];
    }
  }
  return { chronology: chronologyOf(numbers, days, choices), written: numbers.map(id), planned: planned.map(id) };
}

// The rule two chapters follow on their own: by date when both are dated on
// different days, else by number. With only some chapters dated it can go
// in a circle.
function plainAfter(chronology, later, earlier) {
  const laterDays = chronology.days.get(later);
  const earlierDays = chronology.days.get(earlier);
  if (laterDays !== undefined && earlierDays !== undefined && laterDays !== earlierDays) {
    return laterDays > earlierDays;
  }
  return chronology.numbers.get(later) > chronology.numbers.get(earlier);
}

const PROGRESSION_RULES = { lists: new Set(), enums: new Map() };

function pad(number) {
  return String(number).padStart(2, "0");
}

function writeBaseChapter(root, number, fields = "", status = "draft") {
  writeMarkdown(path.join(root, "chapters", `chapter-${pad(number)}.md`), `
title: C${number}
number: ${number}
status: ${status}
${fields}
`, "## Chapter Text\n\nSome prose here.\n");
}

function writeState(root, lists, currentChapter = 5) {
  writeMarkdown(path.join(root, "continuity", "state.md"), `
type: continuity-state
story: base
current-chapter: ${currentChapter}
${lists}
`, "# Continuity State\n");
}

// Rewrites a character's status and adds frontmatter lines such as died-in.
function setCharacter(root, id, status, extra = "") {
  const file = path.join(root, "characters", `${id}.md`);
  const text = fs.readFileSync(file, "utf8").replace(/^(died-in|revived-in): .*\n/gm, "").replace(/^status: .*$/m, `status: ${status}${extra ? `\n${extra}` : ""}`);
  fs.writeFileSync(file, text, "utf8");
}

// Characters ann and bob, and `chapters` drafted chapters with no fields.
// The checks here read only the files that exist.
function baseProject(chapters = 5) {
  const root = path.join(makeTempDir(), "base");
  writeMarkdown(path.join(root, "story.md"), "title: Base\nschema-version: 2");
  for (const name of ["ann", "bob"]) {
    writeMarkdown(path.join(root, "characters", `${name}.md`), `name: ${name}\nrole: supporting\nstatus: alive`);
  }
  for (let number = 1; number <= chapters; number += 1) {
    writeBaseChapter(root, number);
  }
  return root;
}

function continuity(root) {
  return checkContinuity(scanProject(root));
}

describe("the story order", () => {
  test("orders a book dated only in places by story date, whatever order it starts in", () => {
    // Chapter 2 is dated a day after chapter 5, and 3 and 4 have no date: by
    // the plain rule 3 comes after 2 and 5 after 4 by number, but 2 after 5
    // by date (#545). Chapter 5 is a flashback: it comes first, and 3 and 4
    // keep the date of chapter 2, the latest read before them.
    const chronology = chronologyOf([1, 2, 3, 4, 5], { 2: 2, 5: 1 });
    expect([plainAfter(chronology, id(3), id(2)), plainAfter(chronology, id(5), id(4)), plainAfter(chronology, id(2), id(5))]).toEqual([true, true, true]);
    const expected = [1, 5, 2, 3, 4].map(id);
    for (const start of permutations([1, 2, 3, 4, 5].map(id))) {
      expect([...start].sort(chronology.compare)).toEqual(expected);
    }
    expect(chronology.order).toEqual(expected);
    expect(expected.map((later) => expected.filter((earlier) => chronology.after(later, earlier)))).toEqual(expected.map((_, index) => expected.slice(0, index)));
  });

  test("places a planned chapter as an undated one with its number", () => {
    // Chapter 4 is a flashback, dated before chapter 2. Planned 3, read
    // after 2, takes the date of 2 as an undated chapter would.
    const linear = chronologyOf([1, 2, 4], { 2: 5, 4: 1 });
    expect([id(4), id(3), id(9), id(1), id(2)].sort(linear.compare)).toEqual([1, 4, 2, 3, 9].map(id));
    // Chapter 1 leads to 4, and 4 to 2: planned 3 follows 2, the last-read
    // chapter numbered below it, and comes before planned 5.
    const branching = chronologyOf([1, 2, 4], {}, { 1: [4], 4: [2] });
    expect([id(5), id(2), id(3), id(4), id(1)].sort(branching.compare)).toEqual([1, 4, 2, 3, 5].map(id));
    // An id too long to be a number is no planned chapter: it sorts with the
    // unknown chapters, after the known ones.
    const huge = `chapter-${"9".repeat(400)}`;
    expect(sortProgressions([{ from: huge }, { from: id(3) }], linear)).toEqual([{ from: id(3) }, { from: huge }]);
    expect(happensAfter(linear, huge, id(1))).toBe(false);
  });

  test.skipIf(REPEATS_LINUX_CI)("is one consistent order on random partly dated books, which every reader of it follows", () => {
    const random = generator(545);
    for (let round = 0; round < 100; round += 1) {
      const branching = round % 2 === 1;
      const { chronology, written, planned } = randomBook(random, branching);
      const { compare } = chronology;
      const ids = [...written, ...planned];
      const context = `round ${round}: ${JSON.stringify({ written, days: [...chronology.days] })}`;
      // Each pair is compared once, and the broken rules are collected, since
      // an expect for each of a thousand triples costs more than the order.
      const order = new Map(ids.map((left) => [left, new Map(ids.map((right) => [right, compare(left, right)]))]));
      const between = (left, right) => order.get(left).get(right);
      const broken = [];
      const check = (holds, rule, ...chapters) => {
        if (!holds) {
          broken.push(`${rule}: ${chapters.join(", ")}`);
        }
      };
      const dayOf = (chapterId) => chronology.days.get(chapterId);
      const ordered = orderedChronology(chronology);
      for (const left of ids) {
        check(between(left, left) === 0, "a chapter equals itself", left);
        for (const right of ids) {
          if (left !== right) {
            check(Math.abs(between(left, right)) === 1 && between(left, right) === -between(right, left), "one of two comes first", left, right);
          }
          for (const third of ids) {
            check(!(between(left, right) < 0 && between(right, third) < 0) || between(left, third) === -1, "transitive", left, right, third);
          }
          // The whole-book read compares chapters as `compare` orders them.
          check(happensAfter(ordered, left, right) === between(left, right) > 0, "whole-book read", left, right);
          // Two dated chapters keep their date order.
          if (dayOf(left) !== undefined && dayOf(right) !== undefined && dayOf(left) !== dayOf(right)) {
            check(between(left, right) === Math.sign(dayOf(left) - dayOf(right)), "date order", left, right);
          }
          if (!branching) {
            // An undated chapter happens after every chapter read before it.
            check(!(dayOf(left) === undefined && Number(left.slice(8)) > Number(right.slice(8))) || between(left, right) === 1, "undated follows", left, right);
            check(!(written.includes(left) && written.includes(right)) || chronology.after(left, right) === between(left, right) > 0, "after", left, right);
          }
        }
      }
      // A consistent order sorts the same from any start.
      const sorted = [...ids].sort(compare);
      expect([...ids].reverse().sort(compare), context).toEqual(sorted);
      expect(chronology.order, context).toEqual(sorted.filter((chapterId) => written.includes(chapterId)));
      // Where the plain rule is consistent, the order is the same as it.
      const plain = (left, right) => plainAfter(chronology, left, right);
      if (!branching && written.every((left) => written.every((right) => written.every((third) => !(plain(left, right) && plain(right, third)) || plain(left, third))))) {
        for (const left of written) {
          for (const right of written) {
            check(between(left, right) > 0 === plain(left, right), "plain rule", left, right);
          }
        }
      }
      expect(broken, context).toEqual([]);
      if (branching) {
        continue;
      }
      // A progressions list sorted into story order is one validate accepts,
      // and a chapter's state applies exactly the entries at or before it,
      // in that order.
      const progressions = ids.filter(() => random() < 0.5).map((from, index) => ({ from, field: "mood", value: `mood-${index}` })).reverse();
      const errors = [];
      validateProgressions({ progressions: sortProgressions(progressions, chronology) }, "characters/ada.md", PROGRESSION_RULES, chronology, errors);
      expect(errors, context).toEqual([]);
      for (const target of ids) {
        const applied = progressions.filter((entry) => compare(entry.from, target) <= 0).sort((left, right) => compare(left.from, right.from));
        expect(entityStateAt({ progressions }, target, chronology).changes.map((change) => change.from), context).toEqual(applied.map((entry) => entry.from));
      }
    }
  });
});

// The book from review of #545: chapter 2 is dated a day after chapter 5,
// a flashback, and the rest are undated.
function flashbackBook({ chapters = {}, characters = {}, count = 5, state = "" } = {}) {
  const root = path.join(makeTempDir(), "flashback");
  writeMarkdown(path.join(root, "story.md"), "title: Flashback\nschema-version: 2");
  const dates = { 2: "date: 2024-01-02", 5: "date: 2024-01-01" };
  for (let number = 1; number <= count; number += 1) {
    writeMarkdown(path.join(root, "chapters", `${id(number)}.md`), `
title: Chapter ${number}
number: ${number}
status: draft
word-count: 1
${dates[number] ?? ""}
${chapters[number] ?? "characters: []"}
`, "## Chapter Text\n\nWords.\n");
  }
  for (const [characterId, frontmatter] of Object.entries(characters)) {
    writeMarkdown(path.join(root, "characters", `${characterId}.md`), `
name: ${characterId}
role: supporting
${frontmatter}
`, `# ${characterId}\n`);
  }
  if (state !== "") {
    writeMarkdown(path.join(root, "continuity", "state.md"), `
type: continuity-state
story: flashback
current-chapter: 0
${state}
`, "# State\n");
  }
  return root;
}

const progressionList = (...entries) => `progressions:\n${entries.map(([from, field, value]) => `  - from: ${id(from)}\n    field: ${field}\n    value: ${value}`).join("\n")}`;

describe("one order for every command on a book dated only in places", () => {
  test("state, casts, deaths, and the diagram agree", () => {
    const root = flashbackBook({
      chapters: { 4: "characters:\n  - bo", 5: "characters:\n  - bo" },
      characters: {
        ada: `status: alive\nmood: calm\n${progressionList([2, "mood", "hopeful"], [5, "mood", "grim"])}`,
        // Dead in chapter 2 and back from 3, so in casts in 4 and in the
        // flashback 5.
        bo: `status: alive\n${progressionList([2, "status", "deceased"], [3, "status", "alive"])}`,
        cy: "status: alive\ndied-in: chapter-02\nrevived-in: chapter-04"
      }
    });
    // The flashback's change comes first; chapter 3 has both, chapter 1
    // neither.
    expect(entityStateAtChapter(root, "character", "ada", "chapter-03").changes.map((change) => `${change.from} ${change.value}`)).toEqual(["chapter-05 grim", "chapter-02 hopeful"]);
    expect(entityStateAtChapter(root, "character", "ada", "chapter-03").state.mood).toBe("hopeful");
    expect(entityStateAtChapter(root, "character", "ada", "chapter-01").state.mood).toBe("calm");
    const result = checkProjectContinuity(root);
    const found = [...result.errors, ...result.warnings].map((finding) => finding.code);
    expect(found).not.toContain("progression-deceased-in-cast");
    expect(found).not.toContain("revival-before-death");
    const project = scanProject(root);
    const cy = project.characters.find((character) => character.id === "cy");
    expect(characterLifeline(cy, chapterChronology(project)).events.map((event) => `${event.type} ${event.chapter}`)).toEqual(["death chapter-02", "revival chapter-04"]);
    expect(diagramProject(root, { kind: "relationships" }).text).toContain("  class bo,cy revived\n");
  });

  test("story move writes a progressions list validate accepts", () => {
    const root = flashbackBook({ count: 6, characters: { ada: `status: alive\n${progressionList([2, "mood", "a"], [3, "mood", "b"], [6, "mood", "c"])}` } });
    moveEntity(root, { kind: "chapter", id: "chapter-06", number: 7 });
    const text = fs.readFileSync(path.join(root, "characters", "ada.md"), "utf8");
    expect([...text.matchAll(/from: (chapter-\d+)/g)].map((match) => match[1])).toEqual(["chapter-02", "chapter-03", "chapter-07"]);
    expect(validateProject(root).errors.map((finding) => finding.code)).not.toContain("progression-out-of-order");
    // The chronology the move sorts with reads the moved chapter as it will
    // be.
    const moved = renumberedChronology(chapterChronology(scanProject(root)), "chapter-07", "chapter-08", 8);
    expect(moved.order).toEqual(["chapter-01", "chapter-05", "chapter-02", "chapter-03", "chapter-04", "chapter-08"]);
  });

  test("an object found again after it was lost is not gone", () => {
    const root = flashbackBook({
      chapters: { 4: "characters: []\nmentions:\n  - ring" },
      state: "object-state:\n  - artifact: ring\n    status: lost\n    since: chapter-02\n  - artifact: ring\n    status: active\n    since: chapter-03"
    });
    writeMarkdown(path.join(root, "worldbuilding", "artifacts", "ring.md"), "name: Ring\ntype: jewellery\nstatus: active", "# Ring\n");
    const result = checkProjectContinuity(root);
    expect([...result.errors, ...result.warnings].map((finding) => finding.code)).not.toContain("gone-artifact-mentioned");
  });
});

describe("Bun and Node", () => {
  test("give the same lifelines, progression order, and state on random partly dated books, and print the same for the issue's books", async () => {
    // One module, run here under Bun and in one node process: any comparator
    // that sorts differently in the two engines shows up as a difference.
    // The fallback is a bundle of the same source (check:fallback compares
    // them).
    const root = flashbackBook({ characters: { cy: "status: alive\ndied-in: chapter-02\nrevived-in: chapter-04", di: `status: deceased\ndied-in: chapter-05\n${progressionList([2, "mood", "grim"])}` } });
    const file = path.join(makeTempDir(), "books.mjs");
    const source = (name) => JSON.stringify(pathToFileURL(path.join(repoRoot, "src", name)).href);
    fs.writeFileSync(file, `
import { chapterChronology } from ${source("chronology.js")};
import { runCli } from ${source("cli.js")};
import { characterLifeline } from ${source("deaths.js")};
import { entityStateAt, sortProgressions } from ${source("progressions.js")};

export function printed(root) {
  return [["diagram", "relationships"], ["continuity", "--json"]].map((argv) => {
    let text = "";
    const stream = { write: (value) => { text += value; } };
    const code = runCli(argv, { cwd: root, stdout: stream, stderr: stream });
    return { code, text };
  });
}

export function results(rounds) {
  let state = 584;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const lines = [];
  for (let round = 0; round < rounds; round += 1) {
    const count = 3 + Math.floor(random() * 6);
    const chapters = [];
    for (let number = 1; number <= count; number += 1) {
      chapters.push({ id: "chapter-0" + number, number, file: "/b/chapters/chapter-0" + number + ".md", status: "draft", date: random() < 0.4 ? "2024-01-0" + (1 + Math.floor(random() * 5)) : "" });
    }
    const chronology = chapterChronology({ root: "/b", chapters, scenes: [], calendar: null });
    const ids = chapters.map((chapter) => chapter.id);
    const progressions = [];
    for (let left = Math.floor(random() * 4); left > 0; left -= 1) {
      progressions.push({ from: pick(ids), field: "status", value: pick(["alive", "deceased", "missing"]) });
    }
    const character = { id: "x", status: pick(["alive", "deceased"]), diedIn: random() < 0.6 ? pick(ids) : "", revivedIn: random() < 0.4 ? pick(ids) : "" };
    Object.defineProperty(character, "frontmatter", { value: { progressions } });
    lines.push(JSON.stringify([
      characterLifeline(character, chronology),
      sortProgressions(progressions, chronology),
      ids.map((chapterId) => entityStateAt({ status: character.status, progressions }, chapterId, chronology).state.status)
    ]));
  }
  return lines.join("\\n");
}
`);
    const script = `import { printed, results } from ${JSON.stringify(pathToFileURL(file).href)}; process.stdout.write(JSON.stringify({ books: results(200).split("\\n"), cli: printed(${JSON.stringify(root)}) }));`;
    const node = spawnSync("node", ["--input-type=module", "-e", script], { encoding: "utf8" });
    expect(node.stderr).toBe("");
    const bun = await import(file);
    const here = bun.results(200).split("\n");
    const there = JSON.parse(node.stdout);
    expect(there.books).toHaveLength(200);
    expect(there.books.filter((line, index) => line !== here[index])).toEqual([]);
    expect(there.cli).toEqual(bun.printed(root));
    expect(there.cli[0]).toEqual({ code: 0, text: expect.stringContaining("class cy revived") });
    expect(JSON.parse(there.cli[1].text).command).toBe("continuity");
  });
});

describe("non-linear chronology (#172)", () => {
  function prologueProject() {
    const root = baseProject(5);
    writeBaseChapter(root, 1, "date: 2034-01-01");
    for (let number = 2; number <= 5; number += 1) {
      writeBaseChapter(root, number, `date: 2024-05-0${number}`);
    }
    return root;
  }

  test("story knowledge compares dated chapters by date", () => {
    const root = prologueProject();
    writeState(root, `
knowledge-state:
  - character: bob
    knows: who the traitor was
    learned-in: chapter-01
  - character: bob
    knows: the ring is fake
    learned-in: chapter-03
`);
    expect(knowledgeAtChapter(root, "bob", "chapter-02")).toEqual([]);
    expect(knowledgeAtChapter(root, "bob", "chapter-01")).toEqual([
      { knows: "who the traitor was", learnedIn: "chapter-01", audience: "reader" },
      { knows: "the ring is fake", learnedIn: "chapter-03", audience: "character" }
    ]);
  });

  test("a character who dies in 2024 cannot appear in a 2034 prologue", () => {
    const root = prologueProject();
    setCharacter(root, "ann", "deceased", "died-in: chapter-03");
    writeBaseChapter(root, 1, "date: 2034-01-01\npov: ann\ncharacters:\n  - ann");
    writeBaseChapter(root, 2, "date: 2024-05-02\ncharacters:\n  - ann");
    expect(messages(continuity(root).errors)).toEqual(["chapters/chapter-01.md lists ann, who died in chapter-03; move posthumous appearances to mentions"]);
  });

  test("a dual-timeline book compares deaths by date and keeps a clock per strand", () => {
    const root = baseProject(4);
    writeBaseChapter(root, 1, "strand: past\ndate: 1990-01-01");
    writeBaseChapter(root, 2, "strand: present\ndate: 2020-01-01\ncharacters:\n  - ann");
    writeBaseChapter(root, 3, "strand: past\ndate: 1990-01-02\ncharacters:\n  - ann");
    writeBaseChapter(root, 4, "strand: present\ndate: 2020-01-02");
    setCharacter(root, "ann", "deceased", "died-in: chapter-02");
    const result = continuity(root);
    expect(messages(result.errors)).toEqual([]);
    expect(messages(result.warnings).filter((warning) => warning.includes("earlier than"))).toEqual([]);

    // Within a strand the clock still runs forward only.
    writeBaseChapter(root, 3, "strand: past\ndate: 1989-12-31");
    expect(messages(continuity(root).warnings)).toContain("Chapter 3 date 1989-12-31 is earlier than Chapter 1 date 1990-01-01");
  });
});
