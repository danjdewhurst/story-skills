import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { checkContinuity } from "../src/continuity.js";
import {
  checkProjectContinuity,
  createEntity,
  createStoryProject,
  diagramProject,
  removeEntity,
  renameEntity,
  scanProject,
  validateLinks,
  validateProject
} from "../src/story.js";
import { expectLinearGrowthFresh, reusableFixture, startTimer, writeMarkdown, messages } from "./helpers.js";

function writeLocation(root, id, routes) {
  writeMarkdown(path.join(root, "worldbuilding", "locations", `${id}.md`), `
name: ${id}
type: town
${routes}
`, `# ${id}\n`);
}

function writeScene(root, chapter, scene, fields) {
  writeMarkdown(path.join(root, "scenes", `${chapter}-scene-0${scene}.md`), `
title: ${chapter} ${scene}
chapter: ${chapter}
scene: ${scene}
status: draft
${fields}
`, "# Scene\n");
}

const routeBook = reusableFixture("story-routes-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Roads" });
  createEntity(root, { kind: "character", name: "Mara" });
  createEntity(root, { kind: "character", name: "Tom" });
  for (const number of [1, 2]) {
    writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `
title: Chapter ${number}
number: ${number}
status: draft
`, "## Chapter Text\n\nWords.\n");
  }
  // harbor <-> mill 6h (declared once, so two-way); mill -> keep 10h and
  // keep -> mill 20h (each side declares its own); tower is unconnected.
  writeLocation(root, "harbor", "routes:\n  - to: mill\n    hours: 6\n    mode: cart");
  writeLocation(root, "mill", "routes:\n  - to: keep\n    hours: 10");
  writeLocation(root, "keep", "routes:\n  - to: mill\n    hours: 20");
  writeLocation(root, "tower", "");
  return path.basename(root);
});

function routeProject() {
  const { copy, value } = routeBook();
  return path.join(copy, value);
}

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

function writeBaseScene(root, chapter, scene, fields = "") {
  writeMarkdown(path.join(root, "scenes", `chapter-${pad(chapter)}-scene-${pad(scene)}.md`), `
title: Scene ${chapter}.${scene}
chapter: chapter-${pad(chapter)}
scene: ${scene}
status: draft
${fields}
`, "# Scene\n");
}

function addRoutes(root, location, routes) {
  const file = path.join(root, "worldbuilding", "locations", `${location}.md`);
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, text.replace(/^---\n/, `---\nroutes:\n${routes.trim().split("\n").map((line) => `  ${line}`).join("\n")}\n`), "utf8");
}

// Characters ann and bob, locations alpha..delta, and one drafted chapter
// with no fields.
const baseBook = reusableFixture("story-routes-base-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Base" });
  for (const name of ["Ann", "Bob"]) {
    createEntity(root, { kind: "character", name });
  }
  for (const name of ["Alpha", "Beta", "Gamma", "Delta"]) {
    createEntity(root, { kind: "location", name });
  }
  writeBaseChapter(root, 1);
  return path.basename(root);
});

function baseProject() {
  const { copy, value } = baseBook();
  return path.join(copy, value);
}

function continuity(root) {
  return checkContinuity(scanProject(root));
}

// One character, mara, and one drafted chapter.
const maraBook = reusableFixture("story-routes-mara-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Sweep" });
  createEntity(root, { kind: "character", name: "Mara" });
  writeBaseChapter(root, 1);
  return path.basename(root);
});

function maraProject() {
  const { copy, value } = maraBook();
  return path.join(copy, value);
}

function maraScene(root, scene, location, date, time) {
  writeBaseScene(root, 1, scene, `location: ${location}\ncharacters:\n  - mara\ndate: ${date}\ntime: "${time}"`);
}

describe("location routes", () => {
  test("validate and links accept well-formed routes", () => {
    const root = routeProject();
    expect(messages(validateProject(root).errors)).toEqual([]);
    expect(messages(validateLinks(root).errors)).toEqual([]);
  });

  test("validate rejects malformed routes and links rejects missing or self targets", () => {
    const root = routeProject();
    writeLocation(root, "bad", "routes:\n  - hours: -1\n    mode: boat\n  - to: nowhere\n    hours: 2\n  - to: bad\n    hours: 1\n  - plain");
    const errors = messages(validateProject(root).errors);
    expect(errors).toContain("worldbuilding/locations/bad.md route is missing to");
    expect(errors).toContain("worldbuilding/locations/bad.md route to ? hours must be a positive number");
    expect(errors).toContain("worldbuilding/locations/bad.md frontmatter field routes must contain objects");
    const links = messages(validateLinks(root).errors);
    expect(links).toContain("worldbuilding/locations/bad.md route references missing location nowhere");
    expect(links).toContain("worldbuilding/locations/bad.md route points at itself");
  });

  // mode is free text, which the codex and the travel messages show only
  // when it is a string; the schema has always asked for one (#565).
  test("validate asks for quotes around a route mode that is a number or true", () => {
    const root = routeProject();
    writeLocation(root, "ferry", "routes:\n  - to: harbor\n    hours: 2\n    mode: 3\n  - to: mill\n    hours: 1\n    mode: true\n  - to: keep\n    hours: 4\n    mode: \"3\"");
    expect(messages(validateProject(root).errors)).toEqual([
      "worldbuilding/locations/ferry.md route to harbor mode must be text: quote it as mode: \"3\"",
      "worldbuilding/locations/ferry.md route to mill mode must be text: quote it as mode: \"true\""
    ]);
  });

  test("continuity errors when a character outruns the fastest route", () => {
    const root = routeProject();
    // Mara: harbor 08:00 -> keep 20:00 same day = 12h, needs 6 + 10 = 16h.
    writeScene(root, "chapter-01", 1, "location: harbor\ndate: 2024-05-01\ntime: 08:00\npov: mara");
    writeScene(root, "chapter-01", 2, "location: keep\ndate: 2024-05-01\ntime: \"20:00\"\ncharacters:\n  - mara");
    // Tom: keep -> harbor without times over two days = 48h max, needs 20 + 6 = 26h: fine.
    writeScene(root, "chapter-02", 1, "location: keep\ndate: 2024-05-02\ncharacters:\n  - tom");
    writeScene(root, "chapter-02", 2, "location: harbor\ndate: 2024-05-03\ncharacters:\n  - tom");
    const result = checkProjectContinuity(root);
    expect(messages(result.errors)).toEqual([
      "scenes/chapter-01-scene-02.md puts mara at keep 12h after scenes/chapter-01-scene-01.md at harbor, but the fastest route takes 16h"
    ]);
  });

  test("one-way declarations, undated days, unconnected places, and same place stay quiet", () => {
    const root = routeProject();
    // keep -> mill is declared as 20h, so the 10h mill -> keep route does not apply backwards.
    writeScene(root, "chapter-01", 1, "location: keep\ndate: 2024-05-01\ntime: 06:00\ncharacters:\n  - mara");
    writeScene(root, "chapter-01", 2, "location: mill\ndate: 2024-05-01\ntime: \"18:00\"\ncharacters:\n  - mara");
    writeScene(root, "chapter-01", 3, "location: tower\ndate: 2024-05-01\ntime: \"19:00\"\ncharacters:\n  - mara");
    writeScene(root, "chapter-01", 4, "location: mill\ndate: 2024-05-01\ntime: \"19:30\"\ncharacters:\n  - tom");
    writeScene(root, "chapter-01", 5, "location: mill\ndate: 2024-05-01\ntime: \"20:00\"\ncharacters:\n  - tom");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([
      "scenes/chapter-01-scene-02.md puts mara at mill 12h after scenes/chapter-01-scene-01.md at keep, but the fastest route takes 20h"
    ]);
  });

  test("places in separate route networks are not compared", () => {
    const root = routeProject();
    writeLocation(root, "isle", "routes:\n  - to: lighthouse\n    hours: 1");
    writeLocation(root, "lighthouse", "");
    writeScene(root, "chapter-01", 1, "location: harbor\ndate: 2024-05-01\ntime: 08:00\ncharacters:\n  - mara");
    writeScene(root, "chapter-01", 2, "location: isle\ndate: 2024-05-01\ntime: 08:05\ncharacters:\n  - mara");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([]);
  });

  test("route travel stays inside one strand (#345)", () => {
    const root = routeProject();
    createEntity(root, { kind: "character", name: "Ada" });
    // mill -> keep is 5h. Twenty minutes on one calendar is not a journey
    // when the chapters are different strands.
    writeLocation(root, "mill", "routes:\n  - to: keep\n    hours: 5");
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), `
title: The Mill
number: 1
status: draft
strand: "1990"
`, "## Chapter Text\n\nWords.\n");
    writeMarkdown(path.join(root, "chapters", "chapter-02.md"), `
title: The Keep
number: 2
status: draft
strand: "2020"
`, "## Chapter Text\n\nWords.\n");
    writeScene(root, "chapter-01", 1, "location: mill\ndate: 1990-06-01\ntime: \"09:00\"\ncharacters:\n  - ada");
    writeScene(root, "chapter-02", 1, "location: keep\ndate: 1990-06-01\ntime: \"09:20\"\ncharacters:\n  - ada");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([]);

    // The same exact minute at unrouted places is not a clash across strands.
    writeScene(root, "chapter-02", 2, "location: harbour\ndate: 1990-06-01\ntime: \"09:00\"\ncharacters:\n  - ada");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([]);
    fs.rmSync(path.join(root, "scenes", "chapter-02-scene-02.md"));

    // The same twenty minutes inside one strand still outruns the route.
    writeMarkdown(path.join(root, "chapters", "chapter-02.md"), `
title: The Keep
number: 2
status: draft
strand: "1990"
`, "## Chapter Text\n\nWords.\n");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([
      "scenes/chapter-02-scene-01.md puts ada at keep 0.3h after scenes/chapter-01-scene-01.md at mill, but the fastest route takes 5h"
    ]);
  });

  test("rename and remove keep route targets current", () => {
    const root = routeProject();
    renameEntity(root, { kind: "location", id: "mill", name: "Old Mill" });
    expect(fs.readFileSync(path.join(root, "worldbuilding", "locations", "harbor.md"), "utf8")).toContain("to: old-mill");
    removeEntity(root, { kind: "location", id: "old-mill" });
    const harbor = fs.readFileSync(path.join(root, "worldbuilding", "locations", "harbor.md"), "utf8");
    expect(harbor).not.toContain("old-mill");
    expect(harbor).not.toContain("hours: 6");
    expect(messages(validateProject(root).errors)).toEqual([]);
  });
});

describe("routes", () => {
  test("diagram draws only the routes the travel check uses, and validate warns on duplicates (#160)", () => {
    const root = baseProject();
    addRoutes(root, "alpha", "- to: beta\n  hours: 2\n- to: beta\n  hours: 1.5");
    addRoutes(root, "beta", "- to: gamma\n  hours: 0\n- to: delta\n  hours: -1");
    const edges = diagramProject(root, { kind: "locations" }).text.split("\n").filter((line) => line.includes("---") || line.includes("-->"));
    expect(edges).toEqual([`  alpha ---|"1.5h"| beta`]);
    expect(messages(validateProject(root).warnings)).toContain(
      "worldbuilding/locations/alpha.md lists more than one route to beta; the travel check and story diagram use only the fastest"
    );
  });

  test("the chapter POV travels with scenes that have no POV of their own (#165)", () => {
    const root = baseProject();
    addRoutes(root, "alpha", "- to: beta\n  hours: 5");
    writeBaseChapter(root, 1, "pov: ann\ncharacters:\n  - ann\nlocations:\n  - alpha\n  - beta");
    writeBaseScene(root, 1, 1, "date: 2024-05-01\ntime: \"10:00\"\nlocation: alpha");
    writeBaseScene(root, 1, 2, "date: 2024-05-01\ntime: \"10:10\"\nlocation: beta\npov: ann\ncharacters:\n  - ann");
    expect(messages(continuity(root).errors)).toEqual([
      "scenes/chapter-01-scene-02.md puts ann at beta 0.1h after scenes/chapter-01-scene-01.md at alpha, but the fastest route takes 5h"
    ]);
  });

  test("a narrator who is only in mentions does not travel", () => {
    const root = baseProject();
    addRoutes(root, "alpha", "- to: beta\n  hours: 5");
    const scenes = (fields) => {
      writeBaseScene(root, 1, 1, `date: 2024-05-01\ntime: "10:00"\nlocation: alpha\n${fields}`);
      writeBaseScene(root, 1, 2, `date: 2024-05-01\ntime: "10:10"\nlocation: beta\n${fields}`);
    };
    const travel = () => continuity(root).errors.map((finding) => finding.code);
    writeBaseChapter(root, 1, "pov: ann\nmentions:\n  - ann\nlocations:\n  - alpha\n  - beta");
    // From the scene itself, then from its chapter.
    scenes("pov: ann\nmentions:\n  - ann");
    expect(travel()).toEqual([]);
    scenes("");
    expect(travel()).toEqual([]);
    // The chapter's mentions say nothing about a scene's own pov.
    scenes("pov: ann");
    expect(travel()).toEqual(["route-too-fast"]);
    // A scene that shows the narrator counts, whatever else mentions them.
    scenes("pov: ann\ncharacters:\n  - ann\nmentions:\n  - ann");
    expect(travel()).toEqual(["route-too-fast"]);
    // A chapter's POV is not at a scene that only mentions them.
    writeBaseChapter(root, 1, "pov: ann\ncharacters:\n  - ann\nlocations:\n  - alpha\n  - beta");
    scenes("mentions:\n  - ann");
    expect(travel()).toEqual([]);
    // Two places at the same minute, with no route between them.
    fs.rmSync(path.join(root, "worldbuilding", "locations", "alpha.md"));
    writeBaseScene(root, 1, 2, "date: 2024-05-01\ntime: \"10:00\"\nlocation: beta\npov: ann\nmentions:\n  - ann");
    expect(travel()).not.toContain("route-same-time");
  });

  test("decimal route legs that exactly fit the gap are not an error (#166)", () => {
    const root = baseProject();
    addRoutes(root, "alpha", "- to: beta\n  hours: 0.1");
    addRoutes(root, "beta", "- to: gamma\n  hours: 0.2");
    writeBaseChapter(root, 1, "characters:\n  - ann\nlocations:\n  - alpha\n  - gamma");
    writeBaseScene(root, 1, 1, "date: 2024-05-01\ntime: \"10:00\"\nlocation: alpha\ncharacters:\n  - ann");
    writeBaseScene(root, 1, 2, "date: 2024-05-01\ntime: \"10:18\"\nlocation: gamma\ncharacters:\n  - ann");
    expect(messages(continuity(root).errors)).toEqual([]);
    writeBaseScene(root, 1, 2, "date: 2024-05-01\ntime: \"10:17\"\nlocation: gamma\ncharacters:\n  - ann");
    expect(continuity(root).errors).toHaveLength(1);
  });
});

describe("review fixes", () => {
  test("routes to undeclared places never join the travel graph", () => {
    const root = maraProject();
    writeMarkdown(path.join(root, "worldbuilding", "locations", "harbor.md"), "name: Harbor\ntype: town\nroutes:\n  - to: typo\n    hours: 10", "# H\n");
    writeMarkdown(path.join(root, "worldbuilding", "locations", "mill.md"), "name: Mill\ntype: mill\nroutes:\n  - to: typo\n    hours: 10", "# M\n");
    for (const [scene, location, time] of [[1, "harbor", "08:00"], [2, "mill", "09:00"]]) {
      writeMarkdown(path.join(root, "scenes", `chapter-01-scene-0${scene}.md`), `title: S${scene}\nchapter: chapter-01\nscene: ${scene}\nstatus: draft\nlocation: ${location}\ndate: 2024-05-01\ntime: "${time}"\ncharacters:\n  - mara`, "# S\n");
    }
    expect(messages(checkProjectContinuity(root).errors)).toEqual([]);
  });

  test("overlapping sightings use the available time in each route direction (#1058)", () => {
    const root = maraProject();
    writeLocation(root, "fort", "routes:\n  - to: harbour\n    hours: 2");
    writeLocation(root, "harbour", "routes:\n  - to: fort\n    hours: 14");
    maraScene(root, 1, "fort", "2024-05-01", "12:00");
    maraScene(root, 2, "harbour", "2024-05-01", "");
    expect(messages(continuity(root).errors)).toEqual([]);

    writeLocation(root, "fort", "routes:\n  - to: harbour\n    hours: 20");
    writeLocation(root, "harbour", "routes:\n  - to: fort\n    hours: 12");
    maraScene(root, 1, "fort", "2024-05-01", "10:00");
    expect(messages(continuity(root).errors)).toEqual([
      "scenes/chapter-01-scene-01.md puts mara at fort at most 10h after scenes/chapter-01-scene-02.md at harbour, but the fastest route takes 12h"
    ]);
  });

  test("travel checks compare every earlier sighting and read scene times at their widest", () => {
    const root = maraProject();
    writeMarkdown(path.join(root, "worldbuilding", "locations", "x.md"), "name: X\ntype: town\nroutes:\n  - to: y\n    hours: 10\n  - to: z\n    hours: 30", "# X\n");
    writeMarkdown(path.join(root, "worldbuilding", "locations", "y.md"), "name: Y\ntype: town", "# Y\n");
    writeMarkdown(path.join(root, "worldbuilding", "locations", "z.md"), "name: Z\ntype: town", "# Z\n");
    const scene = (chapter, number, fields) => writeMarkdown(path.join(root, "scenes", `${chapter}-scene-0${number}.md`), `title: ${chapter} ${number}\nchapter: ${chapter}\nscene: ${number}\nstatus: draft\ncharacters:\n  - mara\n${fields}`, "# S\n");
    // An untimed scene between two timed ones across midnight hides nothing.
    scene("chapter-01", 1, "location: x\ndate: 2020-01-01\ntime: \"23:00\"");
    scene("chapter-01", 2, "location: x\ndate: 2020-01-02");
    scene("chapter-01", 3, "location: y\ndate: 2020-01-02\ntime: \"01:00\"");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([
      "scenes/chapter-01-scene-03.md puts mara at y 2h after scenes/chapter-01-scene-01.md at x, but the fastest route takes 10h"
    ]);

    // An untimed earlier scene starts at midnight at the latest-possible reading; 25h < 30h.
    for (const number of [1, 2, 3]) {
      fs.rmSync(path.join(root, "scenes", `chapter-01-scene-0${number}.md`));
    }
    scene("chapter-01", 1, "location: x\ndate: 2020-01-01");
    scene("chapter-01", 2, "location: z\ndate: 2020-01-02\ntime: \"01:00\"");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([
      "scenes/chapter-01-scene-02.md puts mara at z at most 25h after scenes/chapter-01-scene-01.md at x, but the fastest route takes 30h"
    ]);

    // Morning to afternoon can span 06:00 to 16:00, so a 9h route is possible.
    scene("chapter-01", 1, "location: x\ndate: 2020-01-01\ntime: morning");
    scene("chapter-01", 2, "location: y\ndate: 2020-01-01\ntime: afternoon");
    expect(messages(checkProjectContinuity(root).errors)).toEqual([]);
  });
});

describe("reports and views", () => {
  test("route errors round the gap down and the route up", () => {
    const root = maraProject();
    writeMarkdown(path.join(root, "worldbuilding", "locations", "a.md"), "name: A\ntype: city\nroutes:\n  - to: b\n    hours: 11");
    writeMarkdown(path.join(root, "worldbuilding", "locations", "b.md"), "name: B\ntype: city\nroutes:\n  - to: a\n    hours: 11");
    maraScene(root, 1, "a", "2024-01-01", "00:00");
    maraScene(root, 2, "b", "2024-01-01", "10:59");
    const error = messages(checkProjectContinuity(root).errors).find((entry) => entry.includes("fastest route"));
    expect(error).toContain("10.9h after");
    expect(error).toContain("takes 11h");
  });
});

describe("sweep fixes", () => {
  test("continuity route checks stay fast with a busy character and a big map", () => {
    const root = maraProject();
    writeLocation(root, "loc-0", "routes:\n  - to: loc-1\n    hours: 1");
    maraScene(root, 1, "loc-0", "2024-01-01", "00:00");
    const project = scanProject(root);
    const [first] = project.scenes;
    const [place] = project.locations;
    // A line of 60 places an hour apart, and 180 more just off its start.
    // Only the check is timed, so neither they nor the scenes need files.
    expect(place.routes).toEqual([{ to: "loc-1", hours: 1 }]);
    const routes = (index) => (index < 59 ? [{ to: `loc-${index + 1}`, hours: 1 }] : index === 59 ? [] : [{ to: "loc-0", hours: 0.01 }]);
    const locations = Array.from({ length: 240 }, (_, index) => ({ ...place, id: `loc-${index}`, routes: routes(index) }));
    // `count` scenes of one character on the line, an hour apart. Each read of
    // a scene's location is counted.
    let reads = 0;
    const timeRun = (count) => {
      const scenes = Array.from({ length: count }, (_, index) => {
        const at = new Date(Date.UTC(2024, 0, 1, index)).toISOString();
        return {
          ...first,
          get location() {
            reads += 1;
            return `loc-${index % 60}`;
          },
          date: at.slice(0, 10),
          time: at.slice(11, 16),
        };
      });
      const stop = startTimer();
      checkContinuity({ ...project, locations, scenes });
      return stop();
    };
    // A shortest-path search for every pair of scenes takes over a second.
    expectLinearGrowthFresh(timeRun, 600, { limit: 500 });
    // Comparing each scene with every earlier one, not only those within the
    // longest route, is too quick here for the timer to see. It reads the
    // locations about 206,000 times in place of 80,000.
    reads = 0;
    timeRun(600);
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(140000);
  });

  test("route checks find the shortest path through a branching map", () => {
    const root = maraProject();
    const routes = { a: [["b", 5], ["c", 1], ["e", 3], ["f", 9], ["g", 4]], b: [["d", 1]], c: [["b", 1], ["d", 7], ["f", 2]], d: [], e: [["d", 2]], f: [["d", 6]], g: [["d", 8]] };
    for (const [id, edges] of Object.entries(routes)) {
      const list = edges.length === 0 ? "" : `\nroutes:\n${edges.map(([to, hours]) => `  - to: ${to}\n    hours: ${hours}`).join("\n")}`;
      writeMarkdown(path.join(root, "worldbuilding", "locations", `${id}.md`), `name: ${id.toUpperCase()}\ntype: city${list}`);
    }
    maraScene(root, 1, "a", "2024-01-01", "00:00");
    maraScene(root, 2, "d", "2024-01-01", "02:00");
    const error = messages(checkProjectContinuity(root).errors).find((entry) => entry.includes("fastest route"));
    expect(error).toContain("takes 3h");
  });

  test("a wide-window sighting in between never hides a travel conflict", () => {
    const root = maraProject();
    writeMarkdown(path.join(root, "worldbuilding", "locations", "x.md"), "name: X\ntype: city\nroutes:\n  - to: y\n    hours: 1.6");
    writeMarkdown(path.join(root, "worldbuilding", "locations", "y.md"), "name: Y\ntype: city");
    maraScene(root, 1, "x", "2024-01-01", "19:00");
    maraScene(root, 2, "y", "2024-01-01", "night");
    maraScene(root, 3, "y", "2024-01-01", "20:30");
    expect(messages(checkProjectContinuity(root).errors)).toContain("scenes/chapter-01-scene-03.md puts mara at y 1.5h after scenes/chapter-01-scene-01.md at x, but the fastest route takes 1.6h");
  });
});
