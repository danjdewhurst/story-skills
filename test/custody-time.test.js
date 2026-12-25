import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { checkContinuity } from "../src/continuity.js";
import { createStoryProject, scanProject, validateLinks, validateProject } from "../src/story.js";
import { messages, REPEATS_LINUX_CI, reusableFixture, writeMarkdown } from "./helpers.js";

// Projects of one, two, and three chapters, each built once and copied.
const baseProjects = [1, 2, 3].map((chapters) => reusableFixture("story-custody-", (cwd) => {
  const created = createStoryProject({ cwd, title: "Custody And Clock", force: false });
  const root = created.root;
  for (let number = 1; number <= chapters; number += 1) {
    writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `
title: Chapter ${number}
number: ${number}
status: draft
word-count: 0
`, `## Chapter Text\n\nWords here.\n`);
  }
  writeMarkdown(path.join(root, "worldbuilding", "artifacts", "moon-blade.md"), `
name: Moon Blade
type: weapon
status: destroyed
`, "# Moon Blade\n");

  const statePath = path.join(root, "continuity", "state.md");
  fs.writeFileSync(statePath, fs.readFileSync(statePath, "utf8").replace("current-chapter: 0", `current-chapter: ${chapters}`), "utf8");
  return path.basename(root);
}));

function baseProject(chapters) {
  const { copy, value } = baseProjects[chapters - 1]();
  return path.join(copy, value);
}

function writeScene(root, chapterNumber, sceneNumber, frontmatter) {
  writeMarkdown(path.join(root, "scenes", `chapter-0${chapterNumber}-scene-0${sceneNumber}.md`), `
title: Scene ${sceneNumber}
chapter: chapter-0${chapterNumber}
scene: ${sceneNumber}
status: draft
${frontmatter.trim()}
`, `## Scene Text\n\nWords here.\n`);
}

function setObjectState(root, yaml) {
  const statePath = path.join(root, "continuity", "state.md");
  const raw = fs.readFileSync(statePath, "utf8");
  fs.writeFileSync(statePath, raw.replace("object-state: []", `object-state:\n${yaml}`), "utf8");
}

// The order of events and the loss of props are rules on parsed fields, so no
// system changes them. macOS and Windows CI run one describe of the three.
const describeRules = describe.skipIf(REPEATS_LINUX_CI);

describe("prop custody", () => {
  test("flags scenes that use a destroyed artifact after its since chapter", () => {
    const root = baseProject(3);
    setObjectState(root, `  - artifact: moon-blade\n    status: destroyed\n    since: chapter-02\n`);
    writeScene(root, 3, 1, `
state-changes:
  - target: moon-blade
    change: "Shattered against the altar"
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toContain(
      "scenes/chapter-03-scene-01.md uses moon-blade, destroyed/lost since chapter-02"
    );
    expect(result.ok).toBe(false);
  });

  test("flags artifact mentions after the since chapter, which link validation accepts", () => {
    const root = baseProject(3);
    setObjectState(root, `  - artifact: moon-blade\n    status: lost\n    since: chapter-01\n`);
    writeScene(root, 2, 1, `
mentions:
  - moon-blade
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toContain(
      "scenes/chapter-02-scene-01.md mentions moon-blade, destroyed/lost since chapter-01"
    );
    const links = messages(validateLinks(root).errors).join("\n");
    expect(links).not.toContain("moon-blade");
  });

  test("rejects mentions that name neither a character nor an artifact", () => {
    const root = baseProject(3);
    writeScene(root, 2, 1, `
mentions:
  - ghost-blade
`);
    expect(messages(validateLinks(root).errors)).toContain(
      "scenes/chapter-02-scene-01.md references missing character or artifact ghost-blade"
    );
  });

  test("flags chapter mentions after the since chapter", () => {
    const root = baseProject(3);
    setObjectState(root, `  - artifact: moon-blade\n    status: destroyed\n    since: chapter-02\n`);
    const chapterPath = path.join(root, "chapters", "chapter-03.md");
    const raw = fs.readFileSync(chapterPath, "utf8");
    fs.writeFileSync(chapterPath, raw.replace("word-count: 0", "word-count: 0\nmentions:\n  - moon-blade"), "utf8");

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toContain("chapters/chapter-03.md mentions moon-blade, destroyed/lost since chapter-02");
    expect(messages(validateLinks(root).errors).join("\n")).not.toContain("moon-blade");
  });

  test("ignores references at or before the since chapter", () => {
    const root = baseProject(3);
    setObjectState(root, `  - artifact: moon-blade\n    status: destroyed\n    since: chapter-02\n`);
    writeScene(root, 1, 1, `
state-changes:
  - target: moon-blade
    change: "Drawn for the first time"
mentions:
  - moon-blade
`);
    writeScene(root, 2, 1, `
mentions:
  - moon-blade
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("ignores artifacts that are not destroyed or lost", () => {
    const root = baseProject(3);
    setObjectState(root, `  - artifact: moon-blade\n    status: active\n    since: chapter-01\n`);
    writeScene(root, 3, 1, `
state-changes:
  - target: moon-blade
    change: "Polished"
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toEqual([]);
  });

  test("an artifact destroyed with no since chapter was lost before the story", () => {
    const root = baseProject(2);
    setObjectState(root, `  - artifact: moon-blade\n    status: destroyed\n`);
    // Remembering it is fine; using it is not.
    writeScene(root, 2, 1, `
mentions:
  - moon-blade
state-changes:
  - target: moon-blade
    change: drawn
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings).join("\n")).not.toContain("no since chapter");
    expect(messages(result.errors)).toEqual(["scenes/chapter-02-scene-01.md uses moon-blade, destroyed/lost before the story"]);
  });

  test("errors when the since chapter does not exist", () => {
    const root = baseProject(2);
    setObjectState(root, `  - artifact: moon-blade\n    status: destroyed\n    since: chapter-09\n`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toContain("continuity/state.md object-state[0] references missing since chapter chapter-09");
  });

  test("skips malformed object-state entries without crashing", () => {
    const root = baseProject(2);
    setObjectState(root, `  - just-a-string\n  - artifact: ""\n    status: destroyed\n    since: chapter-01\n`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).not.toContain(expect.stringContaining("destroyed/lost since"));
  });

  test("skips non-object state-changes when checking custody", () => {
    const root = baseProject(3);
    setObjectState(root, `  - artifact: moon-blade\n    status: destroyed\n    since: chapter-02\n`);
    writeScene(root, 3, 1, `
state-changes:
  - just-a-string
  - 42
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

describeRules("clock and time", () => {
  test("warns on scene timestamps that run backward", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
time: "10:00"
`);
    writeScene(root, 1, 2, `
date: 2026-01-03
time: "09:00"
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings)).toContain("scenes/chapter-01-scene-02.md timestamp runs backward");
    expect(messages(result.errors)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("warns on backward time within the same date", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
time: evening
`);
    writeScene(root, 1, 2, `
date: 2026-01-05
time: dawn
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings)).toContain("scenes/chapter-01-scene-02.md timestamp runs backward");
    expect(messages(result.errors)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("accepts forward-moving timestamps", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
time: "10:00"
`);
    writeScene(root, 1, 2, `
date: 2026-01-05
time: "12:00"
`);
    writeScene(root, 1, 3, `
date: 2026-01-06
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toEqual([]);
    expect(messages(result.warnings)).toEqual([]);
  });

  test("flags travel that allows less time than travel-hours", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
time: "10:00"
`);
    writeScene(root, 1, 2, `
date: 2026-01-05
time: "12:00"
travel-hours: 3
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toContain("scenes/chapter-01-scene-02.md allows only 2h for travel of 3h");
  });

  test("accepts travel within the asserted travel-hours", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
time: "10:00"
`);
    writeScene(root, 1, 2, `
date: 2026-01-05
time: "12:00"
travel-hours: 2
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toEqual([]);
  });

  test("skips travel checks when a timestamp has no time", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
`);
    writeScene(root, 1, 2, `
date: 2026-01-05
time: "12:00"
travel-hours: 3
`);
    writeScene(root, 1, 3, `
date: 2026-01-05
travel-hours: 3
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.errors)).toEqual([]);
  });

  test("no scene dates means no time findings", () => {
    const root = baseProject(2);
    writeScene(root, 1, 1, `
time: "10:00"
`);

    const result = checkContinuity(scanProject(root));
    expect(result).toEqual({ ok: true, errors: [], warnings: [], dismissed: [] });
  });

  test("warns on malformed times and impossible calendar dates", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
time: "10:00"
`);
    writeScene(root, 1, 2, `
date: 2026-02-30
time: "10:00"
`);
    writeScene(root, 1, 3, `
date: 2026-13-01
time: "10:00"
`);
    writeScene(root, 1, 4, `
date: 2026-01-32
time: "10:00"
`);
    writeScene(root, 1, 5, `
date: 2026-01-06
time: "25:00"
`);
    writeScene(root, 1, 6, `
date: 2026-01-07
time: "10:75"
`);
    writeScene(root, 1, 7, `
date: 2026-01-08
time: noon
`);
    writeScene(root, 1, 8, `
date: not-a-date
time: "10:00"
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings)).toContain(`scenes/chapter-01-scene-02.md has malformed date "2026-02-30"`);
    expect(messages(result.warnings)).toContain(`scenes/chapter-01-scene-03.md has malformed date "2026-13-01"`);
    expect(messages(result.warnings)).toContain(`scenes/chapter-01-scene-04.md has malformed date "2026-01-32"`);
    expect(messages(result.warnings)).toContain(`scenes/chapter-01-scene-05.md has malformed time "25:00"`);
    expect(messages(result.warnings)).toContain(`scenes/chapter-01-scene-06.md has malformed time "10:75"`);
    expect(messages(result.warnings)).toContain(`scenes/chapter-01-scene-07.md has malformed time "noon"`);
    expect(messages(result.warnings)).toContain(`scenes/chapter-01-scene-08.md has malformed date "not-a-date"`);
    expect(result.ok).toBe(true);
  });

  test("warns on negative travel-hours", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 2026-01-05
time: "10:00"
travel-hours: -2
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings)).toContain("scenes/chapter-01-scene-01.md has negative travel-hours -2");
  });

  test("warns when a higher-numbered chapter has an earlier date", () => {
    const root = baseProject(3);
    const dated = (number, date) => {
      const chapterPath = path.join(root, "chapters", `chapter-0${number}.md`);
      const raw = fs.readFileSync(chapterPath, "utf8");
      fs.writeFileSync(chapterPath, raw.replace("word-count: 0", `word-count: 0\ndate: ${date}`), "utf8");
    };
    dated(1, "2026-01-10");
    dated(2, "2026-01-10");
    dated(3, "2026-01-01");
    writeScene(root, 1, 1, `
date: 2026-01-10
time: "10:00"
`);

    const result = checkContinuity(scanProject(root));
    // Chapter 1 has a scene, so the scene stands for it in the clock.
    expect(messages(result.warnings)).toContain("Chapter 3 date 2026-01-01 is earlier than scenes/chapter-01-scene-01.md date 2026-01-10");
  });

  test("checks chapter dates when no scene has a date", () => {
    const root = baseProject(3);
    for (const [number, date] of [[1, "2026-01-10"], [2, "2026-01-10"], [3, "2026-01-01"]]) {
      const chapterPath = path.join(root, "chapters", `chapter-0${number}.md`);
      const raw = fs.readFileSync(chapterPath, "utf8");
      fs.writeFileSync(chapterPath, raw.replace("word-count: 0", `word-count: 0\ndate: ${date}`), "utf8");
    }

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings)).toContain("Chapter 3 date 2026-01-01 is earlier than Chapter 1 date 2026-01-10");
    expect(messages(result.errors)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("warns on malformed chapter dates when no scene has a date", () => {
    const root = baseProject(2);
    const chapterPath = path.join(root, "chapters", "chapter-02.md");
    const raw = fs.readFileSync(chapterPath, "utf8");
    fs.writeFileSync(chapterPath, raw.replace("word-count: 0", "word-count: 0\ndate: 2026-02-30"), "utf8");

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings)).toContain(`Chapter 2 has malformed date "2026-02-30"`);
  });

  test("warns on malformed chapter dates and times", () => {
    const root = baseProject(2);
    const chapterPath = path.join(root, "chapters", "chapter-02.md");
    const raw = fs.readFileSync(chapterPath, "utf8");
    fs.writeFileSync(chapterPath, raw.replace("word-count: 0", `word-count: 0\ndate: 2026-02-30`), "utf8");
    const chapterOne = path.join(root, "chapters", "chapter-01.md");
    const rawOne = fs.readFileSync(chapterOne, "utf8");
    fs.writeFileSync(chapterOne, rawOne.replace("word-count: 0", `word-count: 0\ndate: 2026-01-05\ntime: someday`), "utf8");
    writeScene(root, 1, 1, `
date: 2026-01-05
time: "10:00"
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings)).toContain(`Chapter 2 has malformed date "2026-02-30"`);
    expect(messages(result.warnings)).toContain(`Chapter 1 has malformed time "someday"`);
  });

  test("does not turn a backward timestamp into a travel error", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, "date: 2026-01-05\ntime: 12:00");
    writeScene(root, 1, 2, "date: 2026-01-05\ntime: 10:00\ntravel-hours: 1");
    const result = checkContinuity(scanProject(root));
    expect(result.ok).toBe(true);
    expect(messages(result.warnings).join("\n")).toContain("timestamp runs backward");
    expect(messages(result.errors).join("\n")).not.toContain("travel");
  });

  test("warns when scene dates run backward across chapters", () => {
    const root = baseProject(2);
    writeScene(root, 1, 1, "date: 2026-05-01\ntime: 12:00");
    writeScene(root, 2, 1, "date: 2026-01-01\ntime: 12:00");
    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings).join("\n")).toContain("scenes/chapter-02-scene-01.md timestamp runs backward");
  });

  test("continuity reports a character file that failed to parse", () => {
    const root = baseProject(1);
    fs.writeFileSync(path.join(root, "characters", "ada.md"), "not frontmatter\n", "utf8");
    const result = checkContinuity(scanProject(root));
    expect(result.ok).toBe(false);
    expect(messages(result.errors).join("\n")).toContain("characters/ada.md");
  });
});

describeRules("validate checks story dates", () => {
  const setChapterDate = (root, number, date) => {
    const chapterPath = path.join(root, "chapters", `chapter-0${number}.md`);
    fs.writeFileSync(chapterPath, fs.readFileSync(chapterPath, "utf8").replace("word-count: 0", `word-count: 0\ndate: ${date}`), "utf8");
  };

  test("rejects a chapter or scene date that is not a real calendar day", () => {
    const root = baseProject(3);
    setChapterDate(root, 1, "2024-13-45");
    setChapterDate(root, 2, "2023-02-29");
    setChapterDate(root, 3, '"2026-04-31"');
    writeScene(root, 1, 1, "date: 2026-02-30");
    writeScene(root, 1, 2, "date: 0042-00-10");

    const result = validateProject(root);
    expect(result.ok).toBe(false);
    expect(result.errors.filter((entry) => entry.code === "invalid-date").map((entry) => entry.message)).toEqual([
      "chapters/chapter-01.md date must be a real YYYY-MM-DD calendar day, got 2024-13-45",
      "chapters/chapter-02.md date must be a real YYYY-MM-DD calendar day, got 2023-02-29",
      "chapters/chapter-03.md date must be a real YYYY-MM-DD calendar day, got 2026-04-31",
      "scenes/chapter-01-scene-01.md date must be a real YYYY-MM-DD calendar day, got 2026-02-30",
      "scenes/chapter-01-scene-02.md date must be a real YYYY-MM-DD calendar day, got 0042-00-10"
    ]);
  });

  test("accepts real days, leap days, low years, and free text", () => {
    const root = baseProject(3);
    setChapterDate(root, 1, "2024-02-29");
    setChapterDate(root, 2, "2000-02-29");
    setChapterDate(root, 3, "Midwinter, Year of the Long Night");
    writeScene(root, 1, 1, "date: 0050-12-31");
    writeScene(root, 1, 2, `date: ""`);

    const result = validateProject(root);
    expect(result.errors).toEqual([]);
    // Text that is not shaped like a date stays a continuity warning.
    expect(messages(checkContinuity(scanProject(root)).warnings)).toContain('Chapter 3 has malformed date "Midwinter, Year of the Long Night"');
  });
});

describeRules("low-year dates and outline chapters", () => {
  test("accepts dates with years 0000-0099 and orders them", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 0050-01-02
time: "10:00"
`);
    writeScene(root, 1, 2, `
date: 0050-01-01
time: "09:00"
`);

    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings).join("\n")).not.toContain("malformed date");
    expect(messages(result.warnings)).toContain("scenes/chapter-01-scene-02.md timestamp runs backward");
  });

  test("still rejects impossible low-year dates", () => {
    const root = baseProject(1);
    writeScene(root, 1, 1, `
date: 0042-02-30
`);
    const result = checkContinuity(scanProject(root));
    expect(messages(result.warnings).join("\n")).toContain('malformed date "0042-02-30"');
  });

  test("outline-only chapters do not advance the latest chapter", () => {
    const root = baseProject(1);
    // The Chekhov gap counts chapter positions, so chapters 2-4 all exist.
    for (const number of [2, 3, 4]) {
      writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `
title: Later ${number}
number: ${number}
status: outline
word-count: 0
`, "## Chapter Text\n");
    }
    writeMarkdown(path.join(root, "continuity", "promises", "early-gun.md"), `
title: Early Gun
status: planted
planted: chapter-01
`, "# Early Gun\n");

    const result = checkContinuity(scanProject(root));
    const warnings = messages(result.warnings).join("\n");
    expect(warnings).not.toContain("chapters ago");
    expect(warnings).not.toContain("is behind the latest chapter");
    expect(messages(result.errors).join("\n")).not.toContain("is ahead of the latest chapter");

    const draftedPath = path.join(root, "chapters", "chapter-04.md");
    fs.writeFileSync(draftedPath, fs.readFileSync(draftedPath, "utf8").replace("status: outline", "status: draft"), "utf8");
    const drafted = messages(checkContinuity(scanProject(root)).warnings).join("\n");
    expect(drafted).toContain("early-gun.md was planted in chapter-01, 3 chapters ago");
    expect(drafted).toContain("current-chapter 1 is behind the latest chapter 4");
  });
});
