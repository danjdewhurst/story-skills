import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { codexPages } from "../src/codex.js";
import { buildBook, createStoryProject, scanProject } from "../src/story.js";
import { CHMOD_IGNORED, expectLinearTime, makeTempDir, memoryIo, reusableFixture, writeMarkdown } from "./helpers.js";

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// A small mystery: a detective, a victim who dies in chapter 2, a place, a
// relic, an arc, a clue, an open and a resolved question, and a secret in
// the victim's notes.
const mystery = reusableFixture("story-codex-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Lamp & Tide", force: false });
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Arrival\nnumber: 1\nstatus: draft\npov: mara\ncharacters: [mara, tobias]\nlocations: [lamp-house]\narcs-advanced: [the-keeper]\nhook: question", "## Chapter Text\n\nMara climbed to the Lamp House. Tobias waited.\n");
  writeMarkdown(path.join(root, "chapters", "chapter-02.md"), "title: Low Water\nnumber: 2\nstatus: draft\npov: mara\ncharacters: [mara]", "## Chapter Text\n\nThe tide went out without Tobias.\n");
  writeMarkdown(path.join(root, "characters", "mara.md"), "name: Mara <Keeper>\nrole: protagonist\nstatus: alive\nrelationships:\n  - character: tobias\n    type: brother\nlocations: [lamp-house]", "\n# Mara\n\n## Backstory\n\nGrew up in the *lamp* house.\n");
  writeMarkdown(path.join(root, "characters", "tobias.md"), "name: Tobias\nrole: supporting\nstatus: deceased\ndied-in: chapter-02", "\n# Tobias\n\n## Secret\n\nTobias forged the ledger.\n\n| When | Event |\n|------|-------|\n| | |\n");
  writeMarkdown(path.join(root, "worldbuilding", "locations", "lamp-house.md"), "name: Lamp House\ntype: lighthouse\nnotable-characters: [mara]", "\n# Lamp House\n");
  writeMarkdown(path.join(root, "worldbuilding", "artifacts", "brass-key.md"), "name: Brass Key\ntype: object\nstatus: hidden\nowner: tobias", "\n# Brass Key\n");
  writeMarkdown(path.join(root, "plot", "arcs", "the-keeper.md"), "name: The Keeper\ntype: main\nstatus: resolved\ncharacters: [mara]", "\n# The Keeper\n\n## Resolution\n\nMara keeps the light.\n");
  writeMarkdown(path.join(root, "continuity", "clues", "wet-boots.md"), "title: Wet Boots\nstatus: paid-off\nplanted: chapter-01\npayoff: chapter-02\ncharacters: [mara]", "\n# Wet Boots\n");
  writeMarkdown(path.join(root, "continuity", "questions", "who-lit-the-lamp.md"), "title: Who lit the lamp?\nstatus: open\nintroduced: chapter-01", "\n# Who lit the lamp?\n");
  writeMarkdown(path.join(root, "continuity", "questions", "where-is-tobias.md"), "title: Where is Tobias?\nstatus: resolved\nintroduced: chapter-01\nresolved: chapter-02", "\n# Where is Tobias?\n");
  writeMarkdown(path.join(root, "continuity", "promises", "the-lamp-relit.md"), "title: The lamp relit\nstatus: planted\nplanted: chapter-01\narcs: [the-keeper]\ncharacters: [mara]", "\n# The lamp relit\n");
  return path.basename(root);
});

function project(options = {}) {
  const { copy: cwd, value: folder } = mystery();
  const root = path.join(cwd, folder);
  const storyPath = path.join(root, "story.md");
  fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace("schema-version: 2\n", `schema-version: 2\nauthor: Ada Writer\n${options.language ? `language: ${options.language}\n` : ""}`), "utf8");
  return { root, cwd };
}

function readSite(directory) {
  const files = {};
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        files[path.relative(directory, full).split(path.sep).join("/")] = fs.readFileSync(full, "utf8");
      }
    }
  };
  walk(directory);
  return files;
}

describe("build --format codex", () => {
  test("writes a linked page per entity and section to dist/codex", () => {
    const { root } = project();
    const result = buildBook(root, { format: "codex" });
    expect(result).toMatchObject({ format: "codex", outFile: path.join(root, "dist", "codex"), pages: 9 });
    const site = readSite(result.outFile);
    expect(Object.keys(site).sort()).toEqual([
      "arcs/the-keeper.html",
      "artifacts/brass-key.html",
      "characters/mara.html",
      "characters/tobias.html",
      "index.html",
      "locations/lamp-house.html",
      "progress.html",
      "threads.html",
      "timeline.html"
    ]);

    const index = site["index.html"];
    expect(index).toContain('<html lang="en">');
    expect(index).toContain("<title>Lamp &amp; Tide: story bible</title>");
    expect(index).toContain('<a href="characters/mara.html">Mara &lt;Keeper&gt;</a>');
    expect(index).toContain('<a href="timeline.html">Timeline</a>');

    const mara = site["characters/mara.html"];
    expect(mara).toContain('<a href="../characters/tobias.html">Tobias</a> <span class="muted">brother</span>');
    expect(mara).toContain('<a href="../locations/lamp-house.html">Lamp House</a>');
    expect(mara).toContain("<li>1. Arrival</li>");
    expect(mara).toContain('<a href="../index.html">Story bible</a>');
    // Backlinks: the location and arc name Mara.
    expect(mara).toContain('<a href="../locations/lamp-house.html">Lamp House</a> <span class="muted">Location</span>');
    expect(mara).toContain('<a href="../arcs/the-keeper.html">The Keeper</a> <span class="muted">Arc</span>');

    expect(site["arcs/the-keeper.html"]).toContain("<h2>Advanced in</h2>");
    expect(site["timeline.html"]).toContain('<th>POV</th><th>Chapters</th><th>Words</th><th>Share</th></tr></thead><tbody>\n<tr><td><a href="characters/mara.html">Mara &lt;Keeper&gt;</a></td><td>2</td><td>14</td><td>100%</td>');
    expect(site["threads.html"]).toContain("Who lit the lamp?");
    expect(site["threads.html"]).toContain('<tr><td>The lamp relit</td><td>1. Arrival</td><td><a href="arcs/the-keeper.html">The Keeper</a></td><td><a href="characters/mara.html">Mara &lt;Keeper&gt;</a></td></tr>');
    expect(site["progress.html"]).toContain('<a href="arcs/the-keeper.html">The Keeper</a></td><td class="cell">x</td>');

    for (const [file, html] of Object.entries(site)) {
      expect({ file, script: /<script|\bsrc=|https?:\/\//i.test(html) }).toEqual({ file, script: false });
    }
  });

  test("leaves spoilers out unless --spoilers is given", () => {
    const { root } = project();
    const safe = readSite(buildBook(root, { format: "codex" }).outFile);
    const all = Object.values(safe).join("\n");
    for (const secret of ["forged the ledger", "Mara keeps the light", "deceased", "Dies in", "Wet Boots", "Where is Tobias?", "hidden", "Grew up"]) {
      expect({ secret, shown: all.includes(secret) }).toEqual({ secret, shown: false });
    }
    // The artifact's owner is a spoiler, so Tobias's page has no backlink to it.
    expect(safe["characters/tobias.html"]).not.toContain("brass-key");

    const full = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    expect(full["characters/tobias.html"]).toContain("<p>Tobias forged the ledger.</p>");
    expect(full["characters/tobias.html"]).toContain("<tr><th scope=\"row\">Dies in</th><td>2. Low Water</td></tr>");
    expect(full["characters/tobias.html"]).toContain('<a href="../artifacts/brass-key.html">Brass Key</a>');
    // A template's blank table row is not shown.
    expect(full["characters/tobias.html"]).not.toContain("<th>When</th>");
    expect(full["characters/mara.html"]).toContain("<p>Grew up in the <em>lamp</em> house.</p>");
    expect(full["characters/mara.html"]).not.toContain("<h3>Mara</h3>");
    expect(full["threads.html"]).toContain("Wet Boots");
    expect(full["threads.html"]).toContain("Where is Tobias?");
    expect(full["timeline.html"]).toContain("dies in chapter 2");
  });

  test("a spoiler codex shows chapter beats in the plot grid, above the hooks and outcomes", () => {
    const { root } = project();
    const hookRow = "<tr><td>Hook</td><td>question</td><td></td></tr>";
    const plain = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    expect(plain["progress.html"]).toContain(hookRow);
    expect(plain["progress.html"]).not.toContain("<td>Beat</td>");

    const chapter = path.join(root, "chapters", "chapter-02.md");
    fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace("status: draft\n", "status: draft\nbeat: All Is Lost <again>\n"), "utf8");
    const full = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    expect(full["progress.html"]).toContain(`<tr><td>Beat</td><td></td><td>All Is Lost &lt;again&gt;</td></tr>\n${hookRow}`);
    expect(full["progress.html"]).toContain("<tr><td>Outcomes</td>");
    // A beat says how the story turns, so a codex for readers leaves it out.
    const safe = readSite(buildBook(root, { format: "codex" }).outFile);
    expect(safe["progress.html"]).not.toContain("All Is Lost");
    expect(safe["progress.html"]).not.toContain("<td>Beat</td>");
  });

  test("a spoiler codex shows the beats of a book with no arcs (#531)", () => {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "No Arcs", force: false });
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Calm\nnumber: 1\nstatus: draft\nbeat: Opening Image\nhook: question", "## Chapter Text\n\nThe sea was flat.\n");
    writeMarkdown(path.join(root, "chapters", "chapter-02.md"), "title: Storm\nnumber: 2\nstatus: draft", "## Chapter Text\n\nThe sea rose.\n");
    const full = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    expect(full["progress.html"]).toContain("<h2>Plot grid</h2>");
    expect(full["progress.html"]).toContain("<tbody>\n<tr><td>Beat</td><td>Opening Image</td><td></td></tr>\n<tr><td>Hook</td><td>question</td><td></td></tr>");
    fs.rmSync(path.join(root, "dist"), { recursive: true });
    const safe = readSite(buildBook(root, { format: "codex" }).outFile);
    expect(safe["progress.html"]).not.toContain("<h2>Plot grid</h2>");
  });

  test("is byte-identical across builds and clears pages an earlier codex wrote", () => {
    const { root } = project();
    const first = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    const second = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    expect(second).toEqual(first);

    // Pages added by hand, without the generator tag, are kept.
    fs.writeFileSync(path.join(root, "dist", "codex", "about.html"), "<p>About</p>", "utf8");
    fs.writeFileSync(path.join(root, "dist", "codex", "characters", "notes.html"), "<p>Notes</p>", "utf8");
    fs.rmSync(path.join(root, "worldbuilding", "artifacts", "brass-key.md"));
    const third = readSite(buildBook(root, { format: "codex" }).outFile);
    expect(Object.keys(third)).not.toContain("artifacts/brass-key.html");
    expect(fs.existsSync(path.join(root, "dist", "codex", "artifacts"))).toBe(false);
    expect(third["about.html"]).toBe("<p>About</p>");
    expect(third["characters/notes.html"]).toBe("<p>Notes</p>");
  });

  test("refuses to build while the session log does not parse", () => {
    const { root } = project();
    fs.writeFileSync(path.join(root, "progress.md"), "---\nsessions: [\n---\n", "utf8");
    expect(() => buildBook(root, { format: "codex" })).toThrow("Cannot build the codex: fix this file first");
  });

  test("covers scenes, factions, systems, routes, progressions, knowledge, notes markup, and the session log", () => {
    const { root } = project();
    writeMarkdown(path.join(root, "scenes", "chapter-01-scene-01.md"), "title: The Climb\nchapter: chapter-01\nscene: 1\npov: mara\ncharacters: [mara, ghost]\nlocation: harbour\ndate: 2020-05-01\ntime: \"06:00\"", "\n# The Climb\n");
    writeMarkdown(path.join(root, "worldbuilding", "locations", "harbour.md"), "name: Harbour\ntype: port\nroutes:\n  - to: lamp-house\n    hours: 1\n    mode: boat\n  - to: nowhere", "\n# Harbour\n");
    writeMarkdown(path.join(root, "worldbuilding", "factions", "keepers.md"), "name: The Keepers\ntype: guild\nstatus: declining\nmembers: [mara, ghost]\nlocations: [lamp-house]", "\n# Keepers\n");
    writeMarkdown(path.join(root, "worldbuilding", "systems", "tide-law.md"), "name: Tide Law\ntype: law\npronunciation: TIDE-law", "\n# Tide Law\n");
    const tobias = path.join(root, "characters", "tobias.md");
    writeMarkdown(tobias, "name: Tobias\nrole: supporting\nstatus: deceased\ndied-in: chapter-02\nrevived-in: chapter-09\naliases:\n  - name: Toby\n    used-by: mara\nprogressions:\n  - from: chapter-02\n    field: rank\n    value: ghost", [
      "",
      "# Tobias",
      "",
      "| Kin | Tie |",
      "|-----|-----|",
      "| Mara | sister |",
      "",
      "Line one  ",
      "line two\\",
      "line three",
      "",
      "A first paragraph",
      "| Year | Event |",
      "| 1901 | Born |",
      "",
      "- one",
      "  continued",
      "1. first",
      "",
      "Plain line",
      "> A quote",
      "",
      "```",
      "```js",
      "# not a heading",
      "```",
      "",
      "~~~",
      "left open"
    ].join("\n"));
    fs.writeFileSync(path.join(root, "continuity", "state.md"), "---\ntype: continuity-state\nknowledge-state:\n  - character: tobias\n    knows: the ledger was forged\n    learned-in: chapter-01\n  - character: tobias\n    knows: the tide tables\n---\n\n# Continuity State\n", "utf8");
    fs.writeFileSync(path.join(root, "progress.md"), "---\ntype: progress-log\nsessions:\n  - date: 2020-05-01\n    words: 10\n---\n\n# Progress Log\n", "utf8");

    const site = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    const tobiasPage = site["characters/tobias.html"];
    expect(tobiasPage).toContain("<tr><th scope=\"row\">Revived in</th><td>chapter-09</td></tr>");
    expect(tobiasPage).toContain("<li>From 2. Low Water: rank becomes ghost</li>");
    expect(tobiasPage).toContain("<tr><th scope=\"row\">Aliases</th><td>name: Toby, used-by: mara</td></tr>");
    expect(tobiasPage).toContain("<li>the ledger was forged <span class=\"muted\">learned in 1. Arrival</span></li>");
    expect(tobiasPage).toContain("<li>the tide tables <span class=\"muted\">known from the start</span></li>");
    expect(tobiasPage).toContain("<thead><tr><th>Kin</th><th>Tie</th></tr></thead><tbody>\n<tr><td>Mara</td><td>sister</td></tr>");
    expect(tobiasPage).toContain("<p>A first paragraph</p>\n<div class=\"scroll\"><table><tbody>\n<tr><td>Year</td><td>Event</td></tr>\n<tr><td>1901</td><td>Born</td></tr>");
    expect(tobiasPage).toContain("<ul>\n<li>one continued</li>\n</ul>\n<ol>\n<li>first</li>\n</ol>\n<p>Plain line</p>\n<blockquote><p>A quote</p></blockquote>");
    expect(tobiasPage).toContain("<pre><code>```js\n# not a heading</code></pre>\n<pre><code>left open</code></pre>");
    expect(tobiasPage).toContain("<p>Line one<br>line two<br>line three</p>");

    expect(site["locations/harbour.html"]).toContain('<a href="../locations/lamp-house.html">Lamp House</a> <span class="muted">1 h, boat</span><br>nowhere');
    expect(site["locations/lamp-house.html"]).toContain('<a href="../factions/keepers.html">The Keepers</a> <span class="muted">Faction</span>');
    expect(site["factions/keepers.html"]).toContain('<tr><th scope="row">Members</th><td><a href="../characters/mara.html">Mara &lt;Keeper&gt;</a>, ghost</td></tr>');
    expect(site["systems/tide-law.html"]).toContain('<tr><th scope="row">Pronunciation</th><td>TIDE-law</td></tr>');
    expect(site["timeline.html"]).toContain("<td>2020-05-01</td><td>06:00</td><td>The Climb</td><td>1. Arrival</td>");
    expect(site["progress.html"]).toContain("<tr><td>2020-05-01</td><td>10</td></tr>");
  });

  test("reads a long run of spaces inside a notes line in linear time (#587)", () => {
    // A bare project, rendered without writing the site, so the fixed cost
    // stays small next to the notes. Each page reads its notes afresh.
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Lamp", force: false });
    const file = path.join(root, "characters", "mara.md");
    writeMarkdown(file, "name: Mara\nrole: protagonist\nstatus: alive", "\n# Mara\n");
    const scanned = scanProject(root);
    const notes = (body) => {
      fs.writeFileSync(file, `---\nname: Mara\nrole: protagonist\nstatus: alive\n---\n${body}`, "utf8");
      return codexPages(scanned, { spoilers: true }).find((page) => page.path === "characters/mara.html").html;
    };
    expect(notes("\n# Mara\n\nLine one  \nline two\nline three\n")).toContain("<p>Line one<br>line two line three</p>");
    expectLinearTime(notes, (n) => `\n# Mara\n\na${" ".repeat(n)}b\nc\n`, { length: 64000 });
    expectLinearTime(notes, (n) => `\n# Mara\n\n${"> ".repeat(n / 2)}\nc\n`, { length: 64000 });
    expectLinearTime(notes, (n) => `\n# Mara\n\n> ## A${"#".repeat(n)}B\n`, { length: 64000 });
    expectLinearTime(notes, (n) => `\n# Mara\n\n#${" ".repeat(n)}A\u2028B\n`, { length: 64000 });
    expectLinearTime(notes, (n) => `\n# Mara\n\n-${" ".repeat(n)}A\u2028B\n`, { length: 64000 });
    expect(notes("\n# Mara\n\n## A # B ## \n### ###\n")).toContain("<h3>A # B</h3>\n<h4></h4>");
  });

  test("the index gives the synopsis from story.md with --spoilers only, without comments or starter text", () => {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Lamp", force: false });
    const storyPath = path.join(root, "story.md");
    const source = fs.readFileSync(storyPath, "utf8");
    const starter = "Add a 2-3 sentence synopsis here.";
    expect(source).toContain(`## Synopsis\n\n${starter}\n`);
    // What the index holds between its heading and the note on spoilers.
    const index = (synopsis, spoilers = true) => {
      fs.writeFileSync(storyPath, source.replace(starter, synopsis), "utf8");
      const { html } = codexPages(scanProject(root), { spoilers }).find((page) => page.path === "index.html");
      return html.slice(html.indexOf("</h1>\n") + "</h1>\n".length, html.indexOf('<p class="note">'));
    };
    const synopsis = "Mara *lights* the lamp.<!-- Is it the lamp? -->\nTobias <dies>.\n\n- One twist\n\n<!-- cut this -->";
    expect(index(synopsis)).toBe("<p>Mara <em>lights</em> the lamp. Tobias &lt;dies&gt;.</p>\n<ul>\n<li>One twist</li>\n</ul>\n");
    expect(index(synopsis, false)).toBe("");
    expect(index("Since\n1822. Still lit.\n\n7. The lamp")).toBe('<p>Since 1822. Still lit.</p>\n<ol start="7">\n<li>The lamp</li>\n</ol>\n');
    // Code in a quote keeps a > of its own.
    expect(index("> ```\n> > literal\n> # line\n> ```")).toBe("<blockquote><pre><code>&gt; literal\n# line</code></pre></blockquote>\n");
    expect(index("> > ```\n> > > literal\n> > ```\n> Plain.")).toBe("<blockquote><pre><code>&gt; literal</code></pre>\n<p>Plain.</p></blockquote>\n");
    // A comment can open on the heading's own line.
    fs.writeFileSync(storyPath, source.replace(`## Synopsis\n\n${starter}`, "## Synopsis <!-- planning\nPrivate outline.\n-->\nPublic."), "utf8");
    const { html } = codexPages(scanProject(root), { spoilers: true }).find((page) => page.path === "index.html");
    expect(html).toContain("<p>Public.</p>");
    expect(html).not.toMatch(/Private outline|--&gt;/);
    for (const text of [starter, "", "Imported from my draft.docx. Replace with a 2-3 sentence synopsis.", "Imported from drafts. Replace with a 2-3 sentence synopsis.", "Imported from stdin.", "Imported from draft.v2.md.", `<!-- later -->\n${starter}`]) {
      expect({ text, html: index(text) }).toEqual({ text, html: "" });
    }
    expect(index("Imported from draft.docx.\n\nMara lights the lamp.")).toBe("<p>Mara lights the lamp.</p>\n");
    expect(index("Imported from Venice, the glass is a fake.")).toBe("<p>Imported from Venice, the glass is a fake.</p>\n");
  });

  function noteRenderer() {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Lamp", force: false });
    const file = path.join(root, "characters", "mara.md");
    return (...lines) => {
      fs.writeFileSync(file, `---\nname: Mara\nrole: protagonist\nstatus: alive\n---\n\n# Mara\n\n${lines.join("\n")}\n`, "utf8");
      const html = codexPages(scanProject(root), { spoilers: true }).find((page) => page.path === "characters/mara.html").html;
      return html.slice(html.indexOf('<div class="notes">\n') + '<div class="notes">\n'.length, html.indexOf("\n</div>\n</main>"));
    };
  }

  test("notes keep wrapped years in prose", () => {
    const notes = noteRenderer();
    expect(notes("- Born in", "1822. Left in spring.")).toBe("<ul>\n<li>Born in 1822. Left in spring.</li>\n</ul>");
    expect(notes("- Born in", "  1822. Left in spring.")).toBe("<ul>\n<li>Born in 1822. Left in spring.</li>\n</ul>");
    expect(notes("Born in", "1822. Left in", "1840. Never returned.")).toBe("<p>Born in 1822. Left in 1840. Never returned.</p>");
  });

  test("notes join Chinese and Japanese lines without spaces", () => {
    const notes = noteRenderer();
    expect(notes("彼女は毎朝、", "駅の改札を", "通る。", "", "- 她每天", "  乘车。")).toBe("<p>彼女は毎朝、駅の改札を通る。</p>\n<ul>\n<li>她每天乘车。</li>\n</ul>");
  });

  test("long wrapped list items keep combining marks and emphasis at line ends", () => {
    const notes = noteRenderer();
    const lines = Array(2000).fill("  か\u3099");
    expect(notes("- Start", ...lines, "  山", "  *ends*", "  here")).toBe(`<ul>\n<li>Start ${"か\u3099".repeat(lines.length)}山 <em>ends</em> here</li>\n</ul>`);
  });

  test("notes use content columns to distinguish siblings from children", () => {
    const notes = noteRenderer();
    expect(notes("1. a.", " 2. b.", " 3. c.")).toBe("<ol>\n<li>a.</li>\n<li>b.</li>\n<li>c.</li>\n</ol>");
    expect(notes("- a", " - b")).toBe("<ul>\n<li>a</li>\n<li>b</li>\n</ul>");
    expect(notes("1. First", "\t- Child", "", "\tMore", "2. Second")).toBe("<ol>\n<li>First\n<ul>\n<li>Child</li>\n</ul>More</li>\n<li>Second</li>\n</ol>");
    expect(notes(" 9. x", "10. y")).toBe('<ol start="9">\n<li>x</li>\n<li>y</li>\n</ol>');
  });

  test("indented quotes belong to their list item", () => {
    const notes = noteRenderer();
    expect(notes("1. The old rhyme:", "", "   > Salt before silver,", "   > silver before sail.", "", "2. The oath"))
      .toBe("<ol>\n<li>The old rhyme:<blockquote><p>Salt before silver, silver before sail.</p></blockquote></li>\n<li>The oath</li>\n</ol>");
    expect(notes("1. First", "   > A quote", "2. Next")).toBe("<ol>\n<li>First<blockquote><p>A quote</p></blockquote></li>\n<li>Next</li>\n</ol>");
    expect(notes("- First", "  > A quote", "> Outside")).toBe("<ul>\n<li>First<blockquote><p>A quote</p></blockquote></li>\n</ul>\n<blockquote><p>Outside</p></blockquote>");
  });

  test("notes keep lazy continuations in the list but quotes end it", () => {
    const notes = noteRenderer();
    expect(notes("1. a.", "lazy.", "2. b.", "3. c.", "  > A quote")).toBe("<ol>\n<li>a. lazy.</li>\n<li>b.</li>\n<li>c.</li>\n</ol>\n<blockquote><p>A quote</p></blockquote>");
  });

  test("notes keep an empty bullet between items", () => {
    expect(noteRenderer()("- One", "- ", "Plain line")).toBe("<ul>\n<li>One</li>\n<li></li>\n</ul>\n<p>Plain line</p>");
    expect(noteRenderer()("- One", "- ", "- Two")).toBe("<ul>\n<li>One</li>\n<li></li>\n<li>Two</li>\n</ul>");
  });

  test("notes nest bullets", () => {
    const notes = noteRenderer();
    expect(notes("- Fire", "  - since the mill burned", "- Water")).toBe("<ul>\n<li>Fire\n<ul>\n<li>since the mill burned</li>\n</ul></li>\n<li>Water</li>\n</ul>");
  });

  test("notes nest bullets inside numbered items", () => {
    const notes = noteRenderer();
    expect(notes("1. Leaves home", "   - with Kael", "2. Comes back")).toBe("<ol>\n<li>Leaves home\n<ul>\n<li>with Kael</li>\n</ul></li>\n<li>Comes back</li>\n</ol>");
  });

  test("notes render scene breaks", () => {
    const notes = noteRenderer();
    expect(notes("* * *", "After.", "---", "Last.", "___")).toBe("<hr>\n<p>After.</p>\n<hr>\n<p>Last.</p>\n<hr>");
  });

  test("a notes list goes on over blank lines and keeps its first number, and a quote is one block", () => {
    const notes = noteRenderer();
    expect(notes("1. First step", "", "2. Second step", "", "", "3. Third step", "", "After.")).toBe("<ol>\n<li>First step</li>\n<li>Second step</li>\n<li>Third step</li>\n</ol>\n<p>After.</p>");
    expect(notes("7. Seven", "8. Eight")).toBe('<ol start="7">\n<li>Seven</li>\n<li>Eight</li>\n</ol>');
    expect(notes("- One", "", "  More on", "  one.", "", "- Two", "", " Not in the list.")).toBe("<ul>\n<li><p>One</p><p>More on one.</p></li>\n<li>Two</li>\n</ul>\n<p>Not in the list.</p>");
    // A typed indent (an ideographic space) opens a paragraph, not an item's.
    expect(notes("- One", "", "\u3000Then.")).toBe("<ul>\n<li>One</li>\n</ul>\n<p>Then.</p>");
    expect(notes("> The letter ran", "> over two lines.", ">", ">> 1. A *second*", "> # Signed", "", "> Another.", "Plain.", ">")).toBe("<blockquote><p>The letter ran over two lines.</p>\n<ol>\n<li>A <em>second</em></li>\n</ol>\n<h2>Signed</h2></blockquote>\n<blockquote><p>Another.</p></blockquote>\n<p>Plain.</p>");
  });

  test("a notes line that opens with a backtick run closed on that line is prose, not a fence (#704)", () => {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Lamp", force: false });
    const file = path.join(root, "characters", "mara.md");
    fs.writeFileSync(file, "---\nname: Mara\nrole: protagonist\nstatus: alive\n---\n```x``` is the sigil.\n\nNext paragraph.\n", "utf8");
    const html = codexPages(scanProject(root), { spoilers: true }).find((page) => page.path === "characters/mara.html").html;
    expect(html).toContain("<p>Next paragraph.</p>");
    expect(html).not.toContain("<pre><code>");
  });

  test("says when there are no threads, entities, or dated scenes", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Empty Shelf", force: false });
    const site = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    expect(site["threads.html"]).toContain("<h2>Questions</h2>\n<p>None.</p>\n<h2>Promises</h2>\n<p>None.</p>\n<h2>Clues</h2>\n<p>None.</p>");
    expect(site["index.html"]).toContain("<p>No characters, places, or other entities yet.</p>");
    expect(site["timeline.html"]).toContain("No dated scenes or chapters yet.");
  });

  test("sets right-to-left languages from the right", () => {
    const { root } = project({ language: "ar" });
    const site = readSite(buildBook(root, { format: "codex" }).outFile);
    expect(site["index.html"]).toContain('<html lang="ar" dir="rtl">');
  });

  test("measures a book counted in characters in characters", () => {
    const { root } = project({ language: "ja" });
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace("number: 1\n", "number: 1\ntarget-characters: 100\n"), "utf8");
    const second = path.join(root, "chapters", "chapter-02.md");
    // Chapter 2 has fewer words than chapter 1 but more characters.
    fs.writeFileSync(second, fs.readFileSync(second, "utf8").replace("pov: mara\n", "").replace("The tide went out without Tobias.", "Notwithstanding, Tobias disappeared incomprehensibly."), "utf8");
    // A session logged before the book was counted in characters is left out.
    fs.writeFileSync(path.join(root, "progress.md"), "---\ntype: progress-log\nsessions:\n  - date: 2020-05-01\n    words: 10\n  - date: 2020-05-02\n    words: 12\n    characters: 40\n---\n\n# Progress Log\n", "utf8");
    const site = readSite(buildBook(root, { format: "codex" }).outFile);
    expect(site["progress.html"]).toContain("<tbody>\n<tr><td>2020-05-02</td><td>40</td></tr>\n</tbody>");
    expect(site["progress.html"]).toContain('<tr><th scope="row">総文字数</th>');
    expect(site["progress.html"]).toContain("<th>文字数</th><th>目標</th>");
    expect(site["progress.html"]).toMatch(/<td>100 \(\d+%\)<\/td>/);
    // The timeline's point-of-view table counts, shares, and orders by
    // characters too: by words Mara would lead with 67%.
    expect(site["timeline.html"]).toContain("<th>章</th><th>文字数</th>");
    expect(site["timeline.html"]).not.toContain("語数");
    expect(site["timeline.html"]).toContain('<tbody>\n<tr><td>未指定</td><td>1</td><td>50</td><td>56%</td></tr>\n<tr><td><a href="characters/mara.html">Mara &lt;Keeper&gt;</a></td><td>1</td><td>39</td><td>44%</td></tr>\n</tbody>');
  });

  test("refuses a folder that holds other files, the project root, and a file", () => {
    const { root } = project();
    fs.mkdirSync(path.join(root, "dist"), { recursive: true });
    fs.writeFileSync(path.join(root, "dist", "book.html"), "mine", "utf8");
    expect(() => buildBook(root, { format: "codex", out: "dist" })).toThrow("it holds other files");
    expect(fs.readFileSync(path.join(root, "dist", "book.html"), "utf8")).toBe("mine");
    expect(() => buildBook(root, { format: "codex", out: "." })).toThrow("it holds the project");
    expect(() => buildBook(root, { format: "codex", out: "chapters" })).toThrow("it is project source");
    expect(() => buildBook(root, { format: "codex", out: "dist/book.html" })).toThrow("is not a folder");
    expect(() => buildBook(root, { format: "codex", out: " " })).toThrow("--out needs a folder path");
  });

  test.skipIf(process.platform === "win32")("never follows or reads a symlinked index.html to decide a folder is a codex (#548)", () => {
    const { root } = project();
    const codex = buildBook(root, { format: "codex" }).outFile;
    // An earlier codex's index page, but outside the folder.
    const outside = path.join(makeTempDir(), "index.html");
    fs.copyFileSync(path.join(codex, "index.html"), outside);
    fs.rmSync(codex, { recursive: true });
    fs.mkdirSync(codex);
    fs.symlinkSync(outside, path.join(codex, "index.html"));
    expect(() => buildBook(root, { format: "codex" })).toThrow("Refusing to write the codex into dist/codex: it holds other files");
    // Read, /dev/zero would hold the build forever. In a child, so a read
    // that never ends fails the test rather than stalling the suite.
    fs.rmSync(path.join(codex, "index.html"));
    fs.symlinkSync("/dev/zero", path.join(codex, "index.html"));
    const result = spawnSync(process.execPath, [path.join(import.meta.dir, "..", "bin", "story.js"), "build", root, "--format", "codex"], { encoding: "utf8", timeout: 20000 });
    expect(result.signal).toBeNull();
    expect(result.status).toBe(4);
    expect(result.stderr).toContain("Refusing to write the codex into dist/codex: it holds other files");
  });

  test("recognises an earlier codex page of any size from the top of the page (#548)", () => {
    const { root } = project();
    const codex = buildBook(root, { format: "codex", spoilers: true }).outFile;
    // Codex pages over the 5 MiB read limit: the index, and a page this
    // build no longer writes.
    const pad = (file) => fs.appendFileSync(file, `<!--${" ".repeat(5 * 1024 * 1024)}-->`);
    pad(path.join(codex, "index.html"));
    fs.copyFileSync(path.join(codex, "artifacts", "brass-key.html"), path.join(codex, "artifacts", "stale.html"));
    pad(path.join(codex, "artifacts", "stale.html"));
    buildBook(root, { format: "codex", spoilers: true });
    expect(fs.existsSync(path.join(codex, "artifacts", "stale.html"))).toBe(false);
    expect(fs.statSync(path.join(codex, "index.html")).size).toBeLessThan(5 * 1024 * 1024);
  });

  test("--spoilers applies only to the codex, and the CLI reports the pages", () => {
    const { root, cwd } = project();
    expect(() => buildBook(root, { format: "html", spoilers: true })).toThrow("--spoilers applies only to --format codex");
    const result = invoke(cwd, ["build", root, "--format", "codex", "--spoilers"]);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toBe(`Built a codex of 9 pages to ${path.join(root, "dist", "codex")}\n`);
  });
});

describe("codex chapter labels (#712)", () => {
  test("a chapter after an unnumbered one is labelled with the number the book prints", () => {
    const { root } = project();
    // Chapter 2 is a prologue with no number, so chapter 3 prints as 2.
    writeMarkdown(path.join(root, "chapters", "chapter-02.md"), "title: Low Water\nnumber: 2\nnumbered: false\nstatus: draft\npov: mara\ncharacters: [mara]", "## Chapter Text\n\nThe tide went out without Tobias.\n");
    writeMarkdown(path.join(root, "chapters", "chapter-03.md"), "title: The Lantern Room\nnumber: 3\nstatus: draft\npov: mara\ncharacters: [mara]", "## Chapter Text\n\nMara lit the lamp.\n");
    const { outFile } = buildBook(root, { format: "codex" });
    const site = readSite(outFile);
    expect(site["timeline.html"]).toContain("2. The Lantern Room");
    expect(site["timeline.html"]).not.toContain("3. The Lantern Room");
    expect(site["progress.html"]).toContain("2. The Lantern Room");
    expect(site["progress.html"]).not.toContain("3. The Lantern Room");
    expect(site["timeline.html"]).not.toContain("2. Low Water");
  });

  test("the plot grid and the clue matrix head their columns with the printed numbers and the unnumbered chapter's title", () => {
    const { root } = project();
    writeMarkdown(path.join(root, "chapters", "chapter-02.md"), "title: Low Water\nnumber: 2\nnumbered: false\nstatus: draft\npov: mara\ncharacters: [mara]", "## Chapter Text\n\nThe tide went out without Tobias.\n");
    writeMarkdown(path.join(root, "chapters", "chapter-03.md"), "title: The Lantern Room\nnumber: 3\nstatus: draft\npov: mara\ncharacters: [mara]", "## Chapter Text\n\nMara lit the lamp.\n");
    const site = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
    expect(site["progress.html"]).toContain("<th>1</th><th>Low Water</th><th>2</th>");
    expect(site["progress.html"]).not.toContain("<th>3</th>");
    expect(site["threads.html"]).toContain("<th>1</th><th>Low Water</th><th>2</th>");
  });

  test("the presence table gives the printed numbers and the unnumbered chapter's title", () => {
    const { root } = project();
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Arrival\nnumber: 1\nnumbered: false\nstatus: draft\npov: mara\ncharacters: [mara, tobias]", "## Chapter Text\n\nMara climbed.\n");
    writeMarkdown(path.join(root, "chapters", "chapter-03.md"), "title: The Lantern Room\nnumber: 3\nstatus: draft\npov: mara\ncharacters: [mara]", "## Chapter Text\n\nMara lit the lamp.\n");
    writeMarkdown(path.join(root, "characters", "ines.md"), "name: Ines\nrole: minor\nstatus: deceased\ndied-in: chapter-01", "\n# Ines\n");
    const row = (page, name) => page.slice(page.lastIndexOf("<table>")).split("\n").find((line) => line.includes(`${name}</a></td>`));
    // The text of the row's cells, a link as its text.
    const cells = (page, name) => [...row(page, name).matchAll(/<td>(?:<a [^>]*>)?(.*?)(?:<\/a>)?<\/td>/g)].map((match) => match[1]).join(" | ");
    const safe = readSite(buildBook(root, { format: "codex" }).outFile)["timeline.html"];
    expect(cells(safe, "Mara &lt;Keeper&gt;")).toBe("Mara &lt;Keeper&gt; | 3 | Arrival | 2 | 0");
    expect(cells(safe, "Tobias")).toBe("Tobias | 1 | Arrival | Arrival | 0");
    const full = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile)["timeline.html"];
    expect(cells(full, "Tobias")).toBe("Tobias | 1 | Arrival | Arrival | 0 | dies in chapter 1");
    expect(cells(full, "Ines")).toBe("Ines | 0 |  |  | 0 | Arrival");
    expect(cells(full, "Mara &lt;Keeper&gt;")).toBe("Mara &lt;Keeper&gt; | 3 | Arrival | 2 | 0 | ");
  });
});

describe("a refused build lists the pages it wrote (#722)", () => {
  test.skipIf(CHMOD_IGNORED)("build --json lists the pages rewritten before a read-only one refused the run", () => {
    const { root } = project();
    expect(invoke(root, ["build", "--format", "codex"]).code).toBe(0);
    const timeline = path.join(root, "dist", "codex", "timeline.html");
    fs.chmodSync(timeline, 0o444);
    try {
      const result = invoke(root, ["build", "--format", "codex", "--json"]);
      expect(result.code).toBe(4);
      // Every page sorted before timeline.html was rewritten, and is listed.
      const written = JSON.parse(result.out).writes.map((file) => path.relative(root, file));
      expect(written).toEqual([
        "dist/codex/arcs/the-keeper.html",
        "dist/codex/artifacts/brass-key.html",
        "dist/codex/characters/mara.html",
        "dist/codex/characters/tobias.html",
        "dist/codex/index.html",
        "dist/codex/locations/lamp-house.html",
        "dist/codex/progress.html",
        "dist/codex/threads.html"
      ].map((file) => file.split("/").join(path.sep)));
    } finally {
      fs.chmodSync(timeline, 0o644);
    }
  });
});

test("codex paragraphs distinguish escaped backslashes from hard breaks (#971)", () => {
  const { root } = project();
  fs.appendFileSync(path.join(root, "characters", "mara.md"), "\nPath\\\\\ncontinues\\\\\\\nhere.\n");
  const site = readSite(buildBook(root, { format: "codex", spoilers: true }).outFile);
  expect(site["characters/mara.html"]).toContain("<p>Path\\ continues\\<br>here.</p>");
});
