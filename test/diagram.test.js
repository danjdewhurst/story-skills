import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { buildDiagram, DIAGRAM_KINDS } from "../src/diagram.js";
import { createEntity, createStoryProject, diagramProject, scanProject } from "../src/story.js";
import { makeTempDir, memoryIo, REPEATS_LINUX_CI, reusableFixture, writeMarkdown } from "./helpers.js";

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function writeCharacter(root, id, name, status, relationships) {
  writeMarkdown(path.join(root, "characters", `${id}.md`), `
name: ${name}
role: supporting
status: ${status}
relationships:
${relationships.map(([character, type]) => `  - character: ${character}\n    type: ${type}`).join("\n")}
`, `# ${name}\n`);
}

const graphBook = reusableFixture("story-diagram-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Graph: Book", force: false });
  writeCharacter(root, "ada", "Ada \"The Elder\"", "deceased", [["ben", "parent"], ["cy", "rival"]]);
  writeCharacter(root, "ben", "Ben", "alive", [["ada", "child"], ["cy", "sibling"]]);
  writeCharacter(root, "cy", "Cy | Twin", "alive", [["ben", "sibling"], ["ada", "rival"], ["ghost", "friend"]]);
  writeMarkdown(path.join(root, "worldbuilding", "locations", "port.md"), `
name: Port
type: town
region: Coast
routes:
  - to: fort
    hours: 5
    mode: cart
  - to: nowhere
    hours: 1
`, "# Port\n");
  writeMarkdown(path.join(root, "worldbuilding", "locations", "fort.md"), `
name: Fort
type: keep
routes:
  - to: inn
    hours: 2
`, "# Fort\n");
  writeMarkdown(path.join(root, "worldbuilding", "locations", "inn.md"), `
name: Inn
type: inn
routes:
  - to: fort
    hours: 3
`, "# Inn\n");
  for (const number of [1, 2, 3]) {
    writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `
title: Part ${number}
number: ${number}
status: draft
${number === 2 ? "date: 2024-01-01\ntime: 09:30\narcs-advanced:\n  - main-line" : ""}
`, "## Chapter Text\n\nWords.\n");
  }
  writeMarkdown(path.join(root, "scenes", "chapter-01-scene-01.md"), `
title: "Dock: arrival"
chapter: chapter-01
scene: 1
status: draft
date: 2024-01-02
arcs-advanced:
  - main-line
  - missing-arc
`, "# Scene\n");
  createEntity(root, { kind: "arc", name: "Main Line" });
  writeMarkdown(path.join(root, "continuity", "clues", "ash.md"), "title: Ash\nstatus: paid-off\nplanted: chapter-01\npayoff: chapter-03", "# Ash\n");
  writeMarkdown(path.join(root, "continuity", "clues", "glove.md"), "title: Glove\nstatus: planted\nplanted: chapter-02\nred-herring: true", "# Glove\n");
  writeMarkdown(path.join(root, "continuity", "clues", "cut.md"), "title: Cut\nstatus: dropped\nplanted: chapter-01", "# Cut\n");
  return path.basename(root);
});

function diagramFixture() {
  const { copy, value } = graphBook();
  return { root: path.join(copy, value), cwd: copy };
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

function writeState(root, lists, currentChapter = 5) {
  writeMarkdown(path.join(root, "continuity", "state.md"), `
type: continuity-state
story: base
current-chapter: ${currentChapter}
${lists}
`, "# Continuity State\n");
}

function addRoutes(root, location, routes) {
  const file = path.join(root, "worldbuilding", "locations", `${location}.md`);
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, text.replace(/^---\n/, `---\nroutes:\n${routes.trim().split("\n").map((line) => `  ${line}`).join("\n")}\n`), "utf8");
}

// Characters ann and bob, locations alpha..delta, artifact ring, and
// `chapters` drafted chapters with no fields.
function baseProject(chapters = 5) {
  const cwd = makeTempDir();
  const { root } = createStoryProject({ cwd, title: "Base", force: false });
  for (const name of ["Ann", "Bob"]) {
    createEntity(root, { kind: "character", name });
  }
  for (const name of ["Alpha", "Beta", "Gamma", "Delta"]) {
    createEntity(root, { kind: "location", name });
  }
  createEntity(root, { kind: "artifact", name: "Ring" });
  for (let number = 1; number <= chapters; number += 1) {
    writeBaseChapter(root, number);
  }
  writeState(root, "character-state: []\nobject-state: []\nknowledge-state: []", chapters);
  return root;
}

function reviewProject(fields = "") {
  const cwd = makeTempDir();
  const { root } = createStoryProject({ cwd, title: "Fixes", force: false });
  if (fields !== "") {
    const storyPath = path.join(root, "story.md");
    fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace("schema-version: 2\n", `schema-version: 2\n${fields}\n`), "utf8");
  }
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nWords.\n");
  return { root, cwd };
}

function sweepProject(title = "Sweep") {
  const cwd = makeTempDir();
  return createStoryProject({ cwd, title }).root;
}

describe("story diagram", () => {
  // Scanned once for the tests that only draw from it.
  let scanned;
  const graph = () => (scanned ??= scanProject(diagramFixture().root));

  test("relationships draws one edge per pair, family edges heavy, and marks the dead", () => {
    expect(buildDiagram(graph(), "relationships").text).toBe(`flowchart LR
  ada["Ada #quot;The Elder#quot;"]
  ben["Ben"]
  cy["Cy #124; Twin"]
  ada ==>|"parent"| ben
  ada -.-|"rival"| cy
  ben ===|"sibling"| cy
  classDef deceased stroke-dasharray: 4 4,color:#888
  class ada deceased
`);
  });

  test("relationships keeps one family edge per pair in either list order", () => {
    const root = sweepProject();
    for (const reverse of [false, true]) {
      const order = (links) => reverse ? links.reverse() : links;
      writeCharacter(root, "ada", "Ada", "alive", [
        ...order([["ben", "rival"], ["ben", "sibling"]]),
        ...order([["zed", "student"], ["zed", "niece"]])
      ]);
      writeCharacter(root, "ben", "Ben", "alive", order([["ada", "rival"], ["ada", "sibling"]]));
      writeCharacter(root, "zed", "Zed", "alive", order([["ada", "mentor"], ["ada", "uncle"]]));
      const { edges, text } = diagramProject(root, { kind: "relationships" });
      expect(edges).toEqual([
        { from: "ada", to: "ben", label: "sibling", kind: "family" },
        { from: "zed", to: "ada", label: "uncle", kind: "family-directed" }
      ]);
      expect(text).toContain('ada ===|"sibling"| ben');
      expect(text).toContain('zed ==>|"uncle"| ada');
    }
  });

  test("elder links outrank other family links and equal priorities keep the first type", () => {
    const root = sweepProject();
    writeCharacter(root, "ada", "Ada", "alive", [
      ["ben", "cousin"], ["ben", "niece"], ["cy", "rival"], ["cy", "friend"]
    ]);
    writeCharacter(root, "ben", "Ben", "alive", [["ada", "cousin"], ["ada", "uncle"]]);
    writeCharacter(root, "cy", "Cy", "alive", [["ada", "friend"], ["ada", "rival"]]);
    expect(diagramProject(root, { kind: "relationships" }).edges).toEqual([
      { from: "ben", to: "ada", label: "uncle", kind: "family-directed" },
      { from: "ada", to: "cy", label: "rival", kind: "relationship" }
    ]);
  });

  test("locations draws a route declared once as a line and a route declared both ways as two arrows", () => {
    expect(buildDiagram(graph(), "locations").text).toBe(`flowchart LR
  fort["Fort"]
  inn["Inn"]
  port["Port<br/>Coast"]
  fort -->|"2h"| inn
  inn -->|"3h"| fort
  port ---|"5h cart"| fort
`);
  });

  test("timeline groups dated entries by day and escapes colons", () => {
    expect(buildDiagram(graph(), "timeline").text).toBe(`timeline
  title Graph∶ Book
  section 2024-01-01
    09∶30 : Part 2 (told in chapter 2)
  section 2024-01-02
    day : Dock∶ arrival
`);
  });

  test("timeline groups alternate spellings of one custom-calendar day", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Calendar", force: false });
    const storyPath = path.join(root, "story.md");
    fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace(/\n---\n/, `
calendar:
  - month: Thaw
    days: 30
  - era: Age of Embers
    abbrev: AE
---
`), "utf8");
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nWords.\n");
    const scenes = [
      ["Morning", "3 Thaw 302 AE", "09:00"],
      ["Noon", "3rd of Thaw, 302 AE", "12:00"],
      ["Afternoon", "3 Thaw 302", "14:00"],
      ["Tomorrow", "4 Thaw 302 AE", "09:00"]
    ];
    for (const [index, [title, date, time]] of scenes.entries()) {
      const number = index + 1;
      writeMarkdown(path.join(root, "scenes", `chapter-01-scene-0${number}.md`), `
title: ${title}
chapter: chapter-01
scene: ${number}
status: draft
date: "${date}"
time: "${time}"
`, "# Scene\n");
    }

    const diagram = diagramProject(root, { kind: "timeline" });
    expect(diagram.groups).toEqual([
      { label: "3 Thaw 302 AE", kind: "date", nodes: ["chapter-01-scene-01", "chapter-01-scene-02", "chapter-01-scene-03"] },
      { label: "4 Thaw 302 AE", kind: "date", nodes: ["chapter-01-scene-04"] }
    ]);
    expect(diagram.text).toBe(`timeline
  title Calendar
  section 3 Thaw 302 AE
    09∶00 : Morning
    12∶00 : Noon
    14∶00 : Afternoon
  section 4 Thaw 302 AE
    09∶00 : Tomorrow
`);
  });

  test("clues links plant to reveal, dots red herrings, and skips dropped clues", () => {
    const text = buildDiagram(graph(), "clues").text;
    expect(text).toContain("  chapter_01 ~~~ chapter_02\n");
    expect(text).toContain("  chapter_01 -->|\"Ash\"| chapter_03\n");
    expect(text).toContain("  chapter_02 -.->|\"Glove (red herring)\"| clue__unrevealed((\"not yet revealed\"))\n");
    expect(text).not.toContain("Cut");
    expect(text).toContain("class clue__unrevealed open");
  });

  test("arcs joins each arc to the chapters and scenes that advance it", () => {
    const text = buildDiagram(graph(), "arcs").text;
    expect(text).toContain("  arc__main_line([\"Main Line\"])\n");
    expect(text).toContain("  arc__main_line --> chapter_01\n");
    expect(text).toContain("  arc__main_line --> chapter_02\n");
    expect(text).not.toContain("missing");
  });

  test("CLI prints to stdout, writes --out, and rejects unknown kinds", () => {
    const { root, cwd } = diagramFixture();
    const printed = invoke(cwd, ["diagram", "arcs", "--path", root]);
    expect(printed.code).toBe(0);
    expect(printed.out.startsWith("flowchart LR\n")).toBe(true);

    const written = invoke(cwd, ["diagram", "locations", "--path", root, "--out", "dist/map.mmd"]);
    expect(written.code).toBe(0);
    expect(written.out).toContain("Wrote locations diagram to");
    expect(fs.readFileSync(path.join(root, "dist", "map.mmd"), "utf8")).toContain("port ---|\"5h cart\"| fort");

    const bad = invoke(cwd, ["diagram", "weather", "--path", root]);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("Unknown diagram kind: weather. Supported kinds: relationships, locations, timeline, clues, arcs");
  });

  test("--json returns the nodes and edges the Mermaid text is drawn from", () => {
    const { root, cwd } = diagramFixture();
    const json = (kind) => {
      const run = invoke(cwd, ["diagram", kind, "--path", root, "--json"]);
      expect(run.code).toBe(0);
      const { data } = JSON.parse(run.out);
      expect(data.text).toBe(diagramProject(root, { kind }).text);
      return data;
    };

    const relationships = json("relationships");
    expect(relationships.nodes).toEqual([
      { id: "ada", label: "Ada \"The Elder\"", kind: "character", state: "deceased" },
      { id: "ben", label: "Ben", kind: "character", state: "alive" },
      { id: "cy", label: "Cy | Twin", kind: "character", state: "alive" }
    ]);
    expect(relationships.edges).toEqual([
      { from: "ada", to: "ben", label: "parent", kind: "family-directed" },
      { from: "ada", to: "cy", label: "rival", kind: "relationship" },
      { from: "ben", to: "cy", label: "sibling", kind: "family" }
    ]);
    expect(relationships.groups).toBeUndefined();

    const locations = json("locations");
    expect(locations.nodes.find((node) => node.id === "port")).toEqual({ id: "port", label: "Port", kind: "location", region: "Coast" });
    expect(locations.nodes.find((node) => node.id === "fort").region).toBeNull();
    expect(locations.edges).toEqual([
      { from: "fort", to: "inn", label: "2h", kind: "route", hours: 2, mode: null, reverse: true },
      { from: "inn", to: "fort", label: "3h", kind: "route", hours: 3, mode: null, reverse: true },
      { from: "port", to: "fort", label: "5h cart", kind: "route", hours: 5, mode: "cart", reverse: false }
    ]);

    const timeline = json("timeline");
    expect(timeline.title).toBe("Graph: Book");
    expect(timeline.nodes).toEqual([
      { id: "chapter-02", label: "Part 2", kind: "event", date: "2024-01-01", time: "09:30", toldLateIn: 2 },
      { id: "chapter-01-scene-01", label: "Dock: arrival", kind: "event", date: "2024-01-02", time: null, toldLateIn: null }
    ]);
    expect(timeline.edges).toEqual([]);
    expect(timeline.groups).toEqual([
      { label: "2024-01-01", kind: "date", nodes: ["chapter-02"] },
      { label: "2024-01-02", kind: "date", nodes: ["chapter-01-scene-01"] }
    ]);

    const clues = json("clues");
    expect(clues.nodes.map((node) => `${node.kind}:${node.id}`)).toEqual(["chapter:chapter-01", "chapter:chapter-02", "chapter:chapter-03", "unrevealed:unrevealed"]);
    expect(clues.nodes[0]).toEqual({ id: "chapter-01", label: "Part 1", kind: "chapter", number: 1 });
    expect(clues.edges.filter((edge) => edge.kind !== "sequence")).toEqual([
      { from: "chapter-01", to: "chapter-03", label: "Ash", kind: "clue", clue: "ash", revealed: true },
      { from: "chapter-02", to: "unrevealed", label: "Glove", kind: "red-herring", clue: "glove", revealed: false }
    ]);
    expect(clues.edges.filter((edge) => edge.kind === "sequence").map((edge) => `${edge.from}>${edge.to}`)).toEqual(["chapter-01>chapter-02", "chapter-02>chapter-03"]);

    const arcs = json("arcs");
    expect(arcs.nodes[0]).toEqual({ id: "main-line", label: "Main Line", kind: "arc" });
    expect(arcs.edges).toEqual([
      { from: "main-line", to: "chapter-01", label: null, kind: "advances" },
      { from: "main-line", to: "chapter-02", label: null, kind: "advances" }
    ]);
  });

  test("chapter labels are strings with whitespace closed up, as drawn", () => {
    const { root } = diagramFixture();
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: \"  Two   words \"\nnumber: 1\nstatus: draft", "Words.\n");
    writeMarkdown(path.join(root, "chapters", "chapter-02.md"), "title: 42\nnumber: 2\nstatus: draft", "Words.\n");
    const diagram = diagramProject(root, { kind: "arcs" });
    const labels = Object.fromEntries(diagram.nodes.filter((node) => node.kind === "chapter").map((node) => [node.id, node.label]));
    expect(labels).toMatchObject({ "chapter-01": "Two words", "chapter-02": "42" });
    expect(diagram.text).toContain("  chapter_01[\"1. Two words\"]\n");
    expect(diagram.text).toContain("  chapter_02[\"2. 42\"]\n");
  });

  // Each case changed what Mermaid 10, 11, and 12 drew before it was
  // escaped: "#101;" drew "e", backticks made markdown, a %%{init}%%
  // directive set the theme, and on a line holding "style" a colon let
  // Mermaid drop the ";" that ends #quot;.
  test("labels write Mermaid syntax as entity codes", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Mermaid", force: false });
    const character = (id, name, extra = "") => writeMarkdown(path.join(root, "characters", `${id}.md`), `name: ${name}\nrole: supporting\nstatus: alive${extra}`, "# Name\n");
    character("ada", "\"Unit #101; East\"", "\nrelationships:\n  - character: ben\n    type: \"friend #2\"");
    character("ben", "\"`Ben`\"");
    character("cy", "\"50% %%{init: {'theme':'dark'}}%% <b>&\"");
    character("lifestyle-coach", "'Coach:\"Bob\"'");
    const diagram = diagramProject(root, { kind: "relationships" });
    expect(diagram.text).toBe(`flowchart LR
  ada["Unit #35;101; East"]
  ben["#96;Ben#96;"]
  cy["50#37; #37;#37;{init#58; {'theme'#58;'dark'}}#37;#37; &lt;b&gt;&amp;"]
  lifestyle_coach["Coach#58;#quot;Bob#quot;"]
  ada -.-|"friend #35;2"| ben
`);
    expect(diagram.nodes.map((node) => node.label)).toEqual(["Unit #101; East", "`Ben`", "50% %%{init: {'theme':'dark'}}%% <b>&", "Coach:\"Bob\""]);
  });

  // Mermaid 10 ends timeline text at "#" or ";", "#5;" drew a control
  // character, "<br>" broke the line, and a colon in a date section stopped
  // the diagram rendering at all. A calendar's month names may hold any of them.
  test("timeline text writes comment, entity, and directive marks as numeric entity codes", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Room #5; 50%", force: false });
    const storyPath = path.join(root, "story.md");
    fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace(/\n---\n/, "\ncalendar:\n  - month: \"Thaw: #1; 5% <i>\"\n    days: 30\n  - era: Age of Embers\n    abbrev: AE\n---\n"), "utf8");
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nWords.\n");
    writeMarkdown(path.join(root, "scenes", "chapter-01-scene-01.md"), "title: \"Bell: a; b #1 <br> 5% %%{init: {'theme':'dark'}}%%\"\nchapter: chapter-01\nscene: 1\nstatus: draft\ndate: \"3 Thaw: #1; 5% <i>, 12 AE\"", "# Scene\n");
    const diagram = diagramProject(root, { kind: "timeline" });
    expect(diagram.text).toBe(`timeline
  title Room #35;5#59; 50#37;
  section 3 Thaw∶ #35;1#59; 5#37; #60;i>, 12 AE
    day : Bell∶ a#59; b #35;1 #60;br> 5#37; #37;#37;{init∶ {'theme'∶'dark'}}#37;#37;
`);
    expect(diagram.groups).toEqual([{ label: "3 Thaw: #1; 5% <i>, 12 AE", kind: "date", nodes: ["chapter-01-scene-01"] }]);
  });

  // The Mermaid text is rendered from the node and edge model; these golden
  // files pin it byte for byte for every kind on every example. A deliberate
  // change to the output updates the matching file in test/fixtures/diagrams.
  const examplesDir = path.join(import.meta.dir, "..", "examples");
  const goldenDir = path.join(import.meta.dir, "fixtures", "diagrams");
  const examples = fs.readdirSync(examplesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

  test("golden files cover every example and kind", () => {
    expect(fs.readdirSync(goldenDir).sort()).toEqual(examples);
    for (const example of examples) {
      expect(fs.readdirSync(path.join(goldenDir, example)).sort()).toEqual(DIAGRAM_KINDS.map((kind) => `${kind}.mmd`).sort());
    }
  });

  for (const example of examples) {
    // One example is enough off Linux, because no diagram depends on the
    // system. This one has routes, a relationship and dated events, with text
    // that is not ASCII. The graph() tests above cover clue and arc edges.
    test.skipIf(REPEATS_LINUX_CI && example !== "kirimi-eki-no-wasuremono")(`${example} diagrams match their golden files`, () => {
      const project = scanProject(path.join(examplesDir, example));
      for (const kind of DIAGRAM_KINDS) {
        const golden = fs.readFileSync(path.join(goldenDir, example, `${kind}.mmd`), "utf8");
        expect(`${kind}:\n${buildDiagram(project, kind).text}`).toBe(`${kind}:\n${golden}`);
      }
    });
  }
});

describe("diagram labels (#55)", () => {
  test("quotes edge labels so brackets parse, and never emits an empty label", () => {
    const root = baseProject(3);
    writeMarkdown(path.join(root, "continuity", "clues", "silence.md"), `
title: The Silence (odd)
status: planted
planted: chapter-02
payoff: ""
red-herring: true
`, "# Silence\n");
    writeMarkdown(path.join(root, "continuity", "clues", "blank.md"), `
title: ""
status: planted
planted: chapter-01
payoff: chapter-03
`, "# Blank\n");
    addRoutes(root, "alpha", "- to: beta\n  hours: 2\n  mode: boat (fast)");

    const clues = diagramProject(root, { kind: "clues" }).text;
    expect(clues).toContain(`chapter_02 -.->|"The Silence (odd) (red herring)"| clue__unrevealed`);
    expect(clues).toContain(`chapter_01 -->|"blank"| chapter_03`);
    expect(clues).not.toContain("||");
    expect(diagramProject(root, { kind: "locations" }).text).toContain(`alpha ---|"2h boat (fast)"| beta`);

    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), `
title: ""
number: 1
status: draft
date: 2024-01-01
`, "## Chapter Text\n\nText.\n");
    const timeline = diagramProject(root, { kind: "timeline" }).text;
    expect(timeline).toContain("    day : chapter-01\n");
    expect(timeline).not.toMatch(/: *\n/);
  });
});

describe("review fixes", () => {
  test("diagram refuses to write from a partly unreadable project", () => {
    const { root, cwd } = reviewProject();
    writeMarkdown(path.join(root, "characters", "bad.md"), "name: Bad\n      - broken", "# Bad\n");
    expect(diagramProject(root, { kind: "relationships", out: "dist/rel.mmd" })).toMatchObject({ ok: false });
    expect(fs.existsSync(path.join(root, "dist", "rel.mmd"))).toBe(false);
    const result = invoke(cwd, ["diagram", "relationships", "--path", root]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("Diagram failed");
  });

  test("arc nodes never collide with chapter nodes", () => {
    const { root } = reviewProject();
    createEntity(root, { kind: "arc", name: "Chapter 01" });
    const text = diagramProject(root, { kind: "arcs" }).text;
    expect(text).toContain('  arc__chapter_01(["Chapter 01"])');
    expect(text).toContain('  chapter_01["1. One"]');
  });

  test("a chapter named unrevealed does not merge with the not-yet-revealed node", () => {
    const { root } = reviewProject();
    writeMarkdown(path.join(root, "chapters", "unrevealed.md"), "title: Lost\nnumber: 2\nstatus: draft", "## Chapter Text\n\nWords.\n");
    writeMarkdown(path.join(root, "continuity", "clues", "glove.md"), "title: Glove\nstatus: planted\nplanted: unrevealed", "# Glove\n");
    const text = diagramProject(root, { kind: "clues" }).text;
    expect(text).toContain('  unrevealed["2. Lost"]\n');
    expect(text).toContain('  unrevealed -->|"Glove"| clue__unrevealed(("not yet revealed"))\n');
    expect(text).toContain("class clue__unrevealed open");
    expect(text).not.toContain(' unrevealed((');
  });

  test("a chapter whose id sanitizes to the not-yet-revealed node id keeps its own node", () => {
    const { root } = reviewProject();
    writeMarkdown(path.join(root, "chapters", "clue--unrevealed.md"), "title: Odd\nnumber: 2\nstatus: draft", "## Chapter Text\n\nWords.\n");
    writeMarkdown(path.join(root, "continuity", "clues", "glove.md"), "title: Glove\nstatus: planted\nplanted: clue--unrevealed", "# Glove\n");
    const text = diagramProject(root, { kind: "clues" }).text;
    expect(text).toContain('  clue__unrevealed["2. Odd"]\n');
    expect(text).toContain('  clue__unrevealed -->|"Glove"| clue__unrevealed_(("not yet revealed"))\n');
    expect(text).toContain("class clue__unrevealed_ open");
    expect(text).not.toContain("class clue__unrevealed open");
  });
});

describe("reports and views", () => {
  test("diagram ids never collide with Mermaid keywords", () => {
    const root = sweepProject();
    const names = ["End", "Graph", "Flowchart", "Subgraph", "Direction", "Style", "Class",
      "Classdef", "Click", "Linkstyle", "Default", "Call", "Href", "Interpolate"];
    writeCharacter(root, "gus", "Gus", "alive", []);
    for (const name of names) {
      writeCharacter(root, name.toLowerCase(), name, "alive", [["gus", "friend"]]);
      writeCharacter(root, name.toLowerCase() + "-node", name + " Node", "alive", [["gus", "friend"]]);
    }
    const { text, edges } = diagramProject(root, { kind: "relationships" });
    for (const name of names) {
      const id = name.toLowerCase();
      expect(text).toContain(`${id}__node["${name}"]`);
      expect(text).toContain(`${id}_node["${name} Node"]`);
      expect(text).toContain(`${id}_node -.-|"friend"| gus`);
      expect(text).toContain(`${id}__node -.-|"friend"| gus`);
      expect(edges.some((edge) => edge.from === id)).toBe(true);
    }
  });
});
