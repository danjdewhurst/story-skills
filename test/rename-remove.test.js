import { describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { UNDO_LOG } from "../src/files.js";
import { parseFrontmatter } from "../src/frontmatter.js";
import { applyEntityBacklinks, entityReferenceContext, renameLinkTargets } from "../src/mutate-references.js";
import { buildEntity } from "../src/scan-entity-files.js";
import {
  checkProjectContinuity,
  createEntity,
  createStoryProject,
  mergeChapters,
  moveEntity,
  reindexProject,
  removeEntity,
  renameEntity,
  scanProject,
  validateLinks,
  validateProject
} from "../src/story.js";
import { CHMOD_IGNORED, REPEATS_LINUX_CI, expectLinearGrowthFresh, startTimer, memoryIo, messages, reusableFixture, whileWriting, writeMarkdown } from "./helpers.js";

// A new, empty project whose story id is book, without the files no test
// here reads and the empty folders, which place makes as it needs them:
// every test copies the project, and every command walks it.
const blank = reusableFixture("story-blank-", (dir) => {
  const { root } = createStoryProject({ cwd: dir, title: "Book" });
  for (const spare of [".gitignore", "style-sheet.md", "glossary/terms", "plot/arcs", ...["artifacts", "factions", "locations", "systems"].map((kind) => `worldbuilding/${kind}`)]) {
    fs.rmSync(path.join(root, spare), { recursive: true });
  }
  return path.basename(root);
});

function newProject() {
  const { copy, value } = blank();
  return path.join(copy, value);
}

// The project `build` makes from an empty one, made once and copied.
function sharedProject(build) {
  const template = reusableFixture("story-shared-", (dir) => {
    const root = newProject();
    build(root);
    fs.cpSync(root, path.join(dir, "book"), { recursive: true });
  });
  return () => path.join(template().copy, "book");
}

// Writes the file and backlinks story add would, without its checks and its
// reindex, which take most of an add's time.
function place(root, options) {
  const ids = (dir) => fs.readdirSync(path.join(root, dir)).filter((name) => /^chapter-\d/.test(name)).map((name) => path.basename(name, ".md"));
  const chapters = ids("chapters").map((id) => ({ id, number: Number(id.slice(8)) }));
  const scenes = ids("scenes").map((id) => ({ chapter: id.slice(0, id.indexOf("-scene-")), scene: Number(id.slice(id.lastIndexOf("-") + 1)) }));
  const entity = buildEntity({ root, chapters, scenes, unit: {} }, options.kind, options.name, options);
  fs.mkdirSync(path.dirname(entity.file), { recursive: true });
  fs.writeFileSync(entity.file, entity.markdown);
  applyEntityBacklinks(root, options.kind, entity.id, parseFrontmatter(entity.markdown).data);
}

function read(root, ...parts) {
  return fs.readFileSync(path.join(root, ...parts), "utf8");
}

function snapshot(root) {
  const files = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        files[path.relative(root, full)] = fs.readFileSync(full, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function edit(root, relativePath, from, to) {
  const file = path.join(root, relativePath);
  const text = fs.readFileSync(file, "utf8");
  expect(text).toContain(from);
  fs.writeFileSync(file, text.replace(from, () => to));
}

function append(root, relativePath, text) {
  fs.appendFileSync(path.join(root, relativePath), text, "utf8");
}

function listDir(root, dir) {
  return fs.readdirSync(path.join(root, dir)).sort();
}

// Adds `queries` to story.md's frontmatter.
function withQueries(root, lines) {
  edit(root, "story.md", "\n---\n", `\n${["queries:", ...lines].join("\n")}\n---\n`);
}

function queryFilters(root) {
  return parseFrontmatter(read(root, "story.md")).data.queries.map((query) => query.where);
}

// Files outside the project model, which must not stop a command (finding
// 10, #62), and which it leaves as they are, though some name `id`.
function unmanagedFiles(root, id) {
  const files = {
    // Frontmatter that does not parse.
    "notes/aaa.md": "---\nmeta:\n  nested: yes\n---\n",
    "notes/_index.md": "# Notes\n",
    // Larger than a managed file may be.
    "notes/dump.md": `# Dump\n\n${"lorem ipsum ".repeat(500000)}`,
    // Skill notes without frontmatter, in a project folder.
    "continuity/motifs.md": "# Motifs\n\n| Motif | Chapters |\n|---|---|\n| salt | 1 |\n",
    "continuity/theme-audit.md": "# Theme audit\n\nMaren carries the lie.\n",
    "node_modules/story-skills/examples/x/characters/theo.md": `---\nname: Theo\nrelationships:\n  - character: ${id}\n    type: sibling\n---\n`
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return () => {
    for (const [file, text] of Object.entries(files)) {
      expect({ file, kept: read(root, file) === text }).toEqual({ file, kept: true });
    }
  };
}

// Makes fs.rmSync throw for the first path matching `pattern`, standing in
// for a process killed (or a delete refused) at that point. The undo log
// goes too, as a story from before the log would leave it (#604), so a rerun
// finishes where this run stopped. undo.test.js has the rerun with the log,
// which first puts back what the stopped run changed, for a stop at any
// change of a rename and a move.
function stoppedAtRemove(root, pattern, run) {
  const original = fs.rmSync;
  let failed = false;
  fs.rmSync = (target, ...rest) => {
    if (!failed && pattern.test(String(target))) {
      failed = true;
      throw Object.assign(new Error(`EBUSY: resource busy or locked, rm '${target}'`), { code: "EBUSY", syscall: "rm", path: target });
    }
    return original(target, ...rest);
  };
  try {
    expect(run).toThrow("EBUSY");
  } finally {
    fs.rmSync = original;
  }
  fs.rmSync(path.join(root, UNDO_LOG));
}

describe("rename and remove reference rewriting", () => {
  test("rename keeps relationship keys in file order when a key is numeric", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Kael" });
    place(root, { kind: "character", name: "Sera" });
    const relationship = "relationships:\n  - character: kael # brother\n    type: sibling\n    1998: 'parted at the harbour'";
    edit(root, "characters/sera.md", "relationships: []", relationship);

    renameEntity(root, { kind: "character", id: "kael", name: "Zed" });

    expect(read(root, "characters", "sera.md")).toContain(relationship.replace("kael", "zed"));
  });

  test("rename keeps comments and number spelling in a widely indented relationship (#959)", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Kael" });
    place(root, { kind: "character", name: "Sera" });
    const relationship = "relationships:\n  -   character: kael\n      # they no longer speak\n      type: sibling\n      case-no: 0451";
    edit(root, "characters/sera.md", "relationships: []", relationship);
    edit(root, "characters/kael.md", "relationships: []", "relationships:\n  - character: sera\n    type: sibling");

    renameEntity(root, { kind: "character", id: "kael", name: "Zed" });
    expect(read(root, "characters", "sera.md")).toContain(relationship.replace("kael", "zed"));
  });

  // Several findings about what one character rename rewrites and leaves.
  test("rename follows fields, links and saved queries, and leaves everything else as written", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Kael" });
    place(root, { kind: "character", name: "Sera" });
    place(root, { kind: "chapter", name: "One" });
    place(root, { kind: "scene", name: "S", chapter: "chapter-01" });
    const kept = unmanagedFiles(root, "kael");

    // An unrelated file with a __proto__ key (#86).
    edit(root, "characters/sera.md", "status: alive", "status: alive\n__proto__: keep-me");
    const sera = read(root, "characters", "sera.md");
    // The text of the other keys in a changed list item (#167).
    const codes = "    knowledge: the safe code\n    code: 0451\n    price: 1.50\n    tone: 'calm'\n  - target: ring\n    code: 0451\n";
    edit(root, "scenes/chapter-01-scene-01.md", "state-changes: []\n", `state-changes:\n  - character: kael\n${codes}`);
    // Saved story.md queries (#532).
    withQueries(root, [
      "  - name: kael-drafts",
      "    kind: chapters",
      "    where: [status=draft, \" pov = kael \", characters!=kael, kael, title=kael]",
      "  - name: sera",
      "    kind: scenes",
      "    where: [pov=sera]",
      "  - name: unfinished",
      "    kind: scenes"
    ]);
    // Reference-style link definitions (#101), one of them for another file.
    const other = "[other]:\n  <../characters/kael.md notes.md>";
    append(root, "chapters/chapter-01.md", `\nMeet [Kael][k-link].\n\n[k-link]: ../characters/kael.md\n${other}\n`);
    // Every link story links checks, whatever its text holds.
    const title = String.raw`"Kael \"the pilot\""`;
    append(root, "plot/timeline.md", `\n${[
      "[Kael\nVoss](../characters/kael.md)", "[a [b] c](../characters/kael.md)", "[esc\\]](../characters/kael.md#top)",
      "[next line](\n../characters/kael.md\n\"A title\")", "[spaced]( ../characters/kael.md )", "[kael](../characters/kael.md)",
      "[kael kael](<../characters/kael.md>)", "[![kael](../characters/kael.md)](../characters/kael.md)",
      "[encoded](../characters/k%61el%2Emd#top)", "[ref][one]", "[one]: <../characters/kael.md> \"T\"", `[pilot]: ../characters/kael.md ${title}`
    ].join("\n\n")}\n`);
    expect(messages(validateLinks(root).errors)).toEqual([]);
    const notes = {
      // Markdown without frontmatter (finding 14), and with YAML that story
      // does not read (#62).
      "plan.md": ["# Plan\n\nSee [Kael](../characters/kael.md) and [kael](/characters/kael.md#bio).\n[web](https://example.com/kael.md) [top](#kael) [bad](%E0%A4%A.md)\n",
        "# Plan\n\nSee [Kael](../characters/zed.md) and [zed](/characters/zed.md#bio).\n[web](https://example.com/kael.md) [top](#kael) [bad](%E0%A4%A.md)\n"],
      "ideas.md": ["---\ntags:\n- idea\n---\n\nSee [Kael](../characters/kael.md).\n", "---\ntags:\n- idea\n---\n\nSee [Kael](../characters/zed.md).\n"],
      // Percent-encoded names story links finds but does not accept.
      "encoded.md": ["[slash](..%2fcharacters%2Fkael.md) [name](../characters/%6Bael.md)\n\n[one]: ../characters/%6Bael.md\n",
        "[slash](..%2fcharacters%2Fzed.md) [name](../characters/zed.md)\n\n[one]: ../characters/zed.md\n"],
      // A link after an unclosed one.
      "unclosed.md": ["[open](here [k](../characters/kael.md [kael](../characters/kael.md)) [web](https://example.com/kael.md) [none]() [end](\n",
        "[open](here [k](../characters/zed.md [zed](../characters/zed.md)) [web](https://example.com/kael.md) [none]() [end](\n"]
    };
    for (const [name, [text]] of Object.entries(notes)) {
      fs.writeFileSync(path.join(root, "notes", name), text);
    }

    expect(renameEntity(root, { kind: "character", id: "kael", name: "Zed" })).toMatchObject({ id: "zed", warnings: [] });

    expect(read(root, "characters", "zed.md")).toContain("\n# Zed\n");
    kept();
    expect(read(root, "characters", "sera.md")).toBe(sera);
    expect(read(root, "scenes", "chapter-01-scene-01.md")).toContain(`state-changes:\n  - character: zed\n${codes}`);
    expect(queryFilters(root)).toEqual([
      ["status=draft", " pov = zed ", "characters!=zed", "kael", "title=kael"],
      ["pov=sera"],
      undefined
    ]);
    expect(messages(validateProject(root).errors)).toEqual(["story.md query unfinished is missing where"]);
    const chapter = read(root, "chapters", "chapter-01.md");
    expect(chapter).toContain("[k-link]: ../characters/zed.md\n");
    expect(chapter).toContain(other);
    const timeline = read(root, "plot", "timeline.md");
    expect(timeline).not.toMatch(/kael\.md|%61|%2E/);
    expect(timeline).toContain("[zed](../characters/zed.md)");
    expect(timeline).toContain("[kael kael](<../characters/zed.md>)");
    expect(timeline).toContain("[one]: <../characters/zed.md> \"T\"");
    expect(timeline).toContain("[next line](\n../characters/zed.md\n\"A title\")");
    expect(timeline).toContain(`[pilot]: ../characters/zed.md ${title}\n`);
    for (const [name, [, text]] of Object.entries(notes)) {
      expect(read(root, "notes", name)).toBe(text);
    }

    append(root, "plot/timeline.md", `\n[gone]: ../characters/ghost.md ${title}\n`);
    expect(messages(validateLinks(root).errors)).toEqual(["plot/timeline.md links to missing file ../characters/ghost.md"]);
  });

  test("rename rewrites fields and body links only for the renamed kind (findings 1, 8)", () => {
    const root = newProject();
    place(root, { kind: "faction", name: "Marens Guard" });
    place(root, { kind: "location", name: "Marens Guard" });
    place(root, { kind: "artifact", name: "Guard Seal", owner: "marens-guard", location: "marens-guard" });
    append(root, "worldbuilding/artifacts/guard-seal.md", "[marens-guard](../factions/marens-guard.md) and [marens-guard](../locations/marens-guard.md)\n");
    place(root, { kind: "chapter", name: "One" });
    // A `to` key outside routes is no location.
    const change = "state-changes:\n  - character: mara\n    to: marens-guard";
    writeMarkdown(path.join(root, "scenes", "chapter-01-scene-01.md"), `title: S\nchapter: chapter-01\nscene: 1\nstatus: draft\n${change}`, "# S\n");

    renameEntity(root, { kind: "location", id: "marens-guard", name: "Guard Keep" });

    const seal = read(root, "worldbuilding", "artifacts", "guard-seal.md");
    expect(seal).toContain("owner: marens-guard");
    expect(seal).toContain("location: guard-keep");
    expect(seal).toContain("[marens-guard](../factions/marens-guard.md) and [guard-keep](../locations/guard-keep.md)");
    expect(read(root, "scenes", "chapter-01-scene-01.md")).toContain(`${change}\n`);
  });

  test("a scene keeps its id and a chapter its number, and a rename to the same name writes nothing (finding 3, #726)", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Mara Quill" });
    place(root, { kind: "chapter", name: "Arrival", number: 3 });
    place(root, { kind: "scene", name: "Beat", chapter: "chapter-03", scene: 1 });

    expect(renameEntity(root, { kind: "scene", id: "chapter-03-scene-01", name: "The Arrival" }).id).toBe("chapter-03-scene-01");
    expect(listDir(root, "scenes")).toEqual(["_index.md", "chapter-03-scene-01.md"]);
    expect(read(root, "scenes", "chapter-03-scene-01.md")).toContain("title: The Arrival");
    append(root, "chapters/chapter-03.md", "\nMara Quill waited.\n");
    renameEntity(root, { kind: "chapter", id: "chapter-03", name: "Departure" });
    expect(read(root, "chapters", "chapter-03.md")).toContain("\n# Chapter 3: Departure\n");

    const entity = path.join(root, "characters", "mara-quill.md");
    const chapter = path.join(root, "chapters", "chapter-03.md");
    const old = new Date("2020-01-01T00:00:00Z");
    fs.utimesSync(entity, old, old);
    fs.utimesSync(chapter, old, old);
    const before = snapshot(root);
    renameEntity(root, { kind: "character", id: "mara-quill", name: "Mara Quill", prose: true });
    expect(fs.statSync(entity).mtimeMs).toBe(old.getTime());
    expect(fs.statSync(chapter).mtimeMs).toBe(old.getTime());
    expect(snapshot(root)).toEqual(before);
  });

  test("references are left alone when a character and faction share the id, an unquoted number included, and a warning names each file (#579)", () => {
    const root = newProject();
    // add refuses the shared id (#176), but a hand-made project may have one.
    writeMarkdown(path.join(root, "worldbuilding", "factions", "1984.md"), "name: \"1984\"\ntype: political\nstatus: active", "# 1984\n");
    writeMarkdown(path.join(root, "characters", "1984.md"), "name: \"1984\"\nrole: supporting\nstatus: alive", "# 1984\n");
    writeMarkdown(path.join(root, "worldbuilding", "artifacts", "ring.md"), "name: Ring\ntype: other\nstatus: intact\nowner: 1984", "# Ring\n");
    writeMarkdown(path.join(root, "worldbuilding", "locations", "keep.md"), "name: Keep\ntype: keep\ncontrolled-by: \"1984\"", "# Keep\n");

    const result = renameEntity(root, { kind: "character", id: "1984", name: "Orwell" });

    expect(read(root, "worldbuilding", "artifacts", "ring.md")).toContain("owner: 1984");
    expect(read(root, "worldbuilding", "locations", "keep.md")).toContain("controlled-by: \"1984\"");
    expect(result.warnings).toEqual([{
      code: "ambiguous-references",
      message: "references to 1984 in worldbuilding/artifacts/ring.md (owner), worldbuilding/locations/keep.md (controlled-by) could mean the character or faction 1984, and rename left them alone, so they now name the faction: change any that meant the character to orwell",
      file: null,
      chapter: null
    }]);
  });

  test("remove clears nested fields of the removed kind only, and keeps continuity entries unless the entry is about the removed entity (findings 1, 2, 7, 8)", () => {
    const root = newProject();
    place(root, { kind: "location", name: "Port" });
    place(root, { kind: "faction", name: "Port" });
    place(root, { kind: "term", name: "Port" });
    place(root, { kind: "chapter", name: "One", number: 1 });
    place(root, { kind: "character", name: "Mara", location: "port" });
    place(root, { kind: "character", name: "Ilya" });
    place(root, { kind: "artifact", name: "Lantern", owner: "port" });
    const kept = unmanagedFiles(root, "mara");
    writeMarkdown(path.join(root, "continuity", "state.md"), `
type: continuity-state
character-state:
  - character: mara
    location: port
    physical: wounded shoulder
  - character: ilya
    location: port
    physical: unharmed
object-state:
  - artifact: lantern
    owner: mara
    location: port
    status: hidden
  - artifact: map
    location: vault
knowledge-state:
  - character: mara
    knows: the archive was active
    learned-in: chapter-01
`, "# Continuity State\n");

    removeEntity(root, { kind: "term", id: "port" });
    expect(read(root, "characters", "mara.md")).toContain("locations:\n  - port");
    removeEntity(root, { kind: "location", id: "port" });
    expect(read(root, "characters", "mara.md")).toContain("locations: []");
    expect(read(root, "worldbuilding", "artifacts", "lantern.md")).toContain("owner: port");
    let state = read(root, "continuity", "state.md");
    expect(state).toContain("  - character: mara\n    location: \"\"\n    physical: wounded shoulder");
    expect(state).toContain("  - artifact: lantern\n    owner: mara\n    location: \"\"");

    // learned-in: "" would mean "before the story", so the remove is refused (#163).
    expect(() => removeEntity(root, { kind: "chapter", id: "chapter-01" })).toThrow("chapter chapter-01 is still named by died-in, since, learned-in, or a progression's from in continuity/state.md");
    state = read(root, "continuity", "state.md");
    expect(state).toContain("knows: the archive was active");

    // The saved queries that name her stay, and are listed (#532).
    withQueries(root, [
      "  - name: mara-drafts",
      "    kind: chapters",
      "    where: [status=draft, pov=mara]",
      "  - name: without-mara",
      "    kind: scenes",
      "    where: [\"characters != mara\", pov=mara]",
      "  - name: unrelated",
      "    kind: scenes",
      "    where: [pov]"
    ]);
    const story = read(root, "story.md");
    const removed = removeEntity(root, { kind: "character", id: "mara" });
    expect(read(root, "story.md")).toBe(story);
    expect(removed.warnings.filter((warning) => warning.code === "stale-query").map((warning) => [warning.message, warning.file])).toEqual([[
      "story.md queries mara-drafts (pov=mara), without-mara (characters!=mara, pov=mara) still filter on character mara, which remove does not change: update or delete those filters",
      "story.md"
    ]]);
    state = read(root, "continuity", "state.md");
    expect(state).not.toContain("character: mara");
    expect(state).not.toContain("wounded shoulder");
    expect(state).toContain("character: ilya");
    expect(state).toContain("  - artifact: lantern\n    owner: \"\"");
    expect(state).toContain("knowledge-state: []");
    kept();

    removeEntity(root, { kind: "artifact", id: "lantern" });
    expect(read(root, "continuity", "state.md")).toContain("object-state:\n  - artifact: map\n    location: vault\nknowledge-state");
  });

  test("#67 move and rename warn when the new id is already referenced", () => {
    const root = newProject();
    place(root, { kind: "chapter", name: "One" });
    place(root, { kind: "chapter", name: "Two" });
    place(root, { kind: "promise", name: "Gun", planted: "chapter-01", payoff: "chapter-05" });
    const moved = invoke(root, ["move", "chapter", "chapter-02", "--number", "5"]);
    expect(moved.code).toBe(0);
    expect(moved.err).toContain("warning: chapter-05 was already referenced before this move, and those references now point at the moved chapter: continuity/promises/gun.md");

    place(root, { kind: "character", name: "Mara" });
    place(root, { kind: "chapter", name: "Four", number: 4, character: "mara", mention: "bo" });
    const renamed = invoke(root, ["rename", "character", "mara", "Bo"]);
    expect(renamed.code).toBe(0);
    expect(renamed.err).toContain("warning: bo was already referenced before this rename, and those references now point at the renamed character: chapters/chapter-04.md");

    place(root, { kind: "scene", name: "A", chapter: "chapter-01" });
    append(root, "plot/timeline.md", "\n- chapter-05-scene-01 left over\n");
    expect(messages(moveEntity(root, { kind: "scene", id: "chapter-01-scene-01", chapter: "chapter-05" }).warnings).join("\n")).toContain("plot/timeline.md");
  });

  test("#69 rename and remove artifact follow state-changes target and leave custom target fields alone", () => {
    const root = newProject();
    place(root, { kind: "chapter", name: "One" });
    place(root, { kind: "artifact", name: "Moon Blade" });
    place(root, { kind: "scene", name: "Use", chapter: "chapter-01" });
    const scene = "scenes/chapter-01-scene-01.md";
    const custom = "target: moon-blade\nplans:\n  - target: moon-blade\n  - target: sun-blade";
    edit(root, scene, "state-changes: []", `${custom}\nstate-changes:\n  - target: moon-blade\n    change: swung again`);
    const note = path.join(root, "notes", "goals.md");
    writeMarkdown(note, "state-changes:\n  - target: moon-blade\n  - target: sun-blade");
    const original = fs.readFileSync(note, "utf8");
    renameEntity(root, { kind: "artifact", id: "moon-blade", name: "Sun Blade" });
    expect(read(root, scene)).toContain(`${custom}\nstate-changes:\n  - target: sun-blade\n    change: swung again`);
    expect(fs.readFileSync(note, "utf8")).toBe(original);
    removeEntity(root, { kind: "artifact", id: "sun-blade" });
    expect(read(root, scene)).toContain(`${custom}\nstate-changes:\n  - target: ""\n    change: swung again`);
    expect(fs.readFileSync(note, "utf8")).toBe(original);
  });

  test("a differently cased scenes folder counts only if it is the same directory", () => {
    const root = newProject();
    place(root, { kind: "chapter", name: "One" });
    place(root, { kind: "artifact", name: "Compass" });
    place(root, { kind: "scene", name: "Lost", chapter: "chapter-01" });
    const scene = "chapter-01-scene-01.md";
    const change = "state-changes:\n  - target: compass\n    change: lost";
    edit(root, `scenes/${scene}`, "state-changes: []", change);
    const alternate = path.join(root, "Scenes");
    const same = fs.existsSync(alternate);
    if (same) {
      const staging = path.join(root, "temp-scenes");
      fs.renameSync(path.join(root, "scenes"), staging);
      fs.renameSync(staging, alternate);
    } else {
      writeMarkdown(path.join(alternate, scene), change);
    }
    renameEntity(root, { kind: "artifact", id: "compass", name: "Silver Compass" });
    expect(read(root, "scenes", scene)).toContain("target: silver-compass");
    expect(read(root, "Scenes", scene)).toContain(same ? "target: silver-compass" : "target: compass");
  });

  test.skipIf(REPEATS_LINUX_CI)("rename rewrites a long list in linear time", () => {
    // Each run renames a project with `count` mentions of the character.
    const timeRename = (count) => {
      const root = newProject();
      place(root, { kind: "character", name: "Mara" });
      place(root, { kind: "chapter", name: "One" });
      const chapter = path.join(root, "chapters", "chapter-01.md");
      // With no mentions the chapter keeps its empty list, which is the fixed cost.
      if (count > 0) {
        const mentions = Array.from({ length: count }, () => "  - mara").join("\n");
        fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace("mentions: []", `mentions:\n${mentions}`));
      }
      const stop = startTimer();
      renameEntity(root, { kind: "character", id: "mara", name: "Mara Quill" });
      const elapsed = stop();
      const renamed = fs.readFileSync(chapter, "utf8");
      expect(renamed.match(/^ {2}- mara-quill$/gm) ?? []).toHaveLength(count);
      expect(renamed).not.toMatch(/^ {2}- mara$/m);
      return elapsed;
    };
    expectLinearGrowthFresh(timeRename, 12000, { limit: 3000 });
  });

  test.skipIf(REPEATS_LINUX_CI)("unclosed links stay linear", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Kael" });
    const context = entityReferenceContext(root, "character", "kael");
    const file = path.join(root, "plot", "timeline.md");
    for (const end of ["", ")"]) {
      expectLinearGrowthFresh((size) => {
        const body = `${"[a](".repeat(size)}${end}`;
        const elapsed = startTimer();
        renameLinkTargets(root, file, body, context, "zed");
        return elapsed();
      }, 16000);
    }
  }, 60000);
});

describe("commands that refuse change nothing", () => {
  // Chapters 2 and 5 are placeholders with the same text, as are the two
  // scenes of chapter 5, and a stray scene file is in chapter 9's place.
  const crowded = sharedProject((root) => {
    place(root, { kind: "character", name: "Bo" });
    place(root, { kind: "character", name: "Sera Voss" });
    place(root, { kind: "faction", name: "Night Watch" });
    place(root, { kind: "artifact", name: "Key", owner: "night-watch" });
    place(root, { kind: "chapter", name: "TBD", number: 2, mention: "ghost" });
    place(root, { kind: "chapter", name: "Three", number: 3 });
    place(root, { kind: "chapter", name: "TBD", number: 5, mention: "ghost" });
    place(root, { kind: "scene", name: "Beat", chapter: "chapter-05" });
    place(root, { kind: "scene", name: "Beat", chapter: "chapter-05" });
    writeMarkdown(path.join(root, "scenes", "chapter-09-scene-01.md"), "title: Stray\nchapter: chapter-09\nscene: 1\nstatus: draft");
    // Finished adds are listed in the registries; an interrupted move is not.
    reindexProject(root);
  });

  test("rename, add and names", () => {
    const root = crowded();
    // Renamed by hand, so its registry row is stale (#579).
    edit(root, "characters/_index.md", "Sera Voss", "Sera");
    const before = snapshot(root);
    const rename = (kind, id, name) => () => renameEntity(root, { kind, id, name });

    // Findings 0 and 12.
    expect(rename("character", "bo", "???")).toThrow("Cannot derive a kebab-case id");
    expect(rename("character", "sera-voss", "Bo")).toThrow("character bo already exists");
    // A missing id, though an entity has the new name and another references
    // the id (#181, #192, #579).
    const missing = invoke(root, ["rename", "character", "ghost", "Bo"]);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain("character ghost does not exist");
    const noSuchPerson = rename("character", "no-such-person", "Sera Voss");
    expect(noSuchPerson).toThrow("character no-such-person does not exist");
    // A marker for another rename, or one that does not parse, is no evidence.
    const marker = path.join(root, ".story-rename.tmp");
    for (const text of [JSON.stringify({ kind: "character", id: "someone-else", newId: "sera-voss", name: "Sera Voss" }), "{"]) {
      fs.writeFileSync(marker, text);
      expect(noSuchPerson).toThrow("character no-such-person does not exist");
    }
    fs.rmSync(marker);

    // An id another kind uses in a shared reference field (#176).
    expect(rename("faction", "night-watch", "Bo")).toThrow("bo is already a character id, and controlled-by and owner references could not tell the faction from the character");
    expect(() => createEntity(root, { kind: "faction", name: "Bo" })).toThrow("bo is already a character id");
    expect(() => createEntity(root, { kind: "character", name: "Night Watch" })).toThrow("night-watch is already a faction id");
    expect(() => createEntity(root, { kind: "artifact", name: "Bo" })).toThrow("mentions references");

    // A trailing project path (#88).
    const added = invoke(root, ["add", "character", "Ann", "Bee", "."]);
    expect(added.code).toBe(2);
    expect(added.err).toContain('"." looks like a project path: story add takes the project as --path .');
    expect(invoke(root, ["names", "Zora", "."]).err).toContain("story names takes the project as --path");
    expect(invoke(path.dirname(root), ["add", "character", "Ann", `./${path.basename(root)}`]).err).toContain("looks like a project path");

    // A project file whose frontmatter does not parse (#62).
    for (const [file, text, message] of [
      ["continuity/exemptions.md", "---\nnot yaml\n---\n", /continuity[\\/]exemptions\.md: .*; nothing was changed/],
      ["worldbuilding/artifacts/odd.md", "---\nname: Odd\nmeta:\n  nested: yes\n---\n", "Cannot rename: fix this file first (story validate reports it):\n- worldbuilding/artifacts/odd.md: Unsupported frontmatter line: nested: yes (line 4)"]
    ]) {
      fs.writeFileSync(path.join(root, file), text);
      expect(rename("character", "bo", "Zed")).toThrow(message);
      fs.rmSync(path.join(root, file));
    }
    // A file name the undo log cannot record, which Windows cannot hold.
    if (process.platform !== "win32") {
      const note = path.join(root, "a\\b.md");
      fs.writeFileSync(note, "[Bo](characters/bo.md)\n");
      expect(rename("character", "bo", "Zed")).toThrow("nothing was changed");
      expect(fs.readFileSync(note, "utf8")).toBe("[Bo](characters/bo.md)\n");
      fs.rmSync(note);
    }
    expect(snapshot(root)).toEqual(before);

    // Kinds that share no field may share an id, and a slash may be in a name.
    createEntity(root, { kind: "location", name: "Bo" });
    expect(invoke(root, ["add", "character", "AC/DC"]).code).toBe(0);
  });

  test("move", () => {
    const root = crowded();
    const before = snapshot(root);
    const cases = [
      // Only chapters and scenes move, and the kinds have plurals (#97).
      [{ kind: "", id: "x" }, "An entity kind is required: expected one of chapter, scene"],
      [{ kind: "villain", id: "x" }, "Unsupported entity kind: villain: expected one of chapter, scene"],
      [{ kind: "research", id: "x" }, "not research notes;"],
      [{ kind: "matter", id: "x" }, "not matter pages;"],
      [{ kind: "characters", id: "x" }, "story move works on chapters and scenes, not characters;"],
      [{ kind: "chapter", id: "" }, "move requires a chapter or scene id"],
      [{ kind: "chapter", id: "chapter-03", number: 2 }, "chapter-02 already exists: move it first. To make room, renumber from the highest chapter down"],
      // Onto an identical placeholder (#191, #193, #194).
      [{ kind: "chapter", id: "chapter-02", number: 5 }, "chapter-05 already exists: move it first"],
      [{ kind: "scene", id: "chapter-05-scene-01", scene: 2 }, "chapter-05-scene-02 already exists"],
      [{ kind: "chapter", id: "chapter-02" }, "move chapter requires --number <n>"],
      [{ kind: "chapter", id: "chapter-07", number: 4 }, "chapter chapter-07 does not exist"],
      [{ kind: "chapter", id: "chapter-02", number: 2 }, "chapter-02 is already chapter 2"],
      [{ kind: "chapter", id: "chapter-05", number: 9 }, "scenes/chapter-09-scene-01.md already exists; nothing was changed"],
      [{ kind: "scene", id: "chapter-05-scene-01" }, "move scene requires --chapter <id>, --scene <n>, or both"],
      [{ kind: "scene", id: "chapter-05-scene-01", chapter: "chapter-07" }, "chapter chapter-07 does not exist"],
      [{ kind: "scene", id: "chapter-05-scene-01", scene: 1 }, "is already scene 1"],
      // Its own chapter is no move to the end of it (#179).
      [{ kind: "scene", id: "chapter-05-scene-01", chapter: "chapter-05" }, "chapter-05-scene-01 is already scene 1 of chapter-05"],
      [{ kind: "scene", id: "nope-scene-01", scene: 1 }, "scene nope-scene-01 does not exist"]
    ];
    for (const [options, message] of cases) {
      expect(() => moveEntity(root, options)).toThrow(message);
    }
    expect(snapshot(root)).toEqual(before);
  });
});

// An editor saves a file after the command read it: the command must not
// delete or replace the save (#547).
describe("edits saved while rename, remove, or move runs", () => {
  // Runs `command` while `save` replaces `file` at the moment `written` is
  // written, and returns the error the command threw.
  function withSave(written, file, command) {
    const saved = `${fs.readFileSync(file, "utf8")}\nSaved meanwhile.\n`;
    const spy = whileWriting(written, () => fs.writeFileSync(file, saved));
    try {
      command();
    } catch (error) {
      return { error, saved };
    } finally {
      spy.mockRestore();
    }
    throw new Error("the command did not stop");
  }

  test("rename and remove keep the old file when it is saved meanwhile", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Ann" });
    place(root, { kind: "faction", name: "Guard" });
    place(root, { kind: "artifact", name: "Seal", owner: "guard" });
    const oldFile = path.join(root, "characters", "ann.md");
    const newFile = path.join(root, "characters", "anna.md");
    const renamed = withSave(newFile, oldFile, () => renameEntity(root, { kind: "character", id: "ann", name: "Anna" }));
    expect(renamed.error.message).toBe("characters/ann.md changed on disk while story was deleting it, so it was left as it is, and the copy written at characters/anna.md was removed");
    expect(renamed.error.hint).toBe("Run the same command again to finish with the change");
    expect(renamed.error.exitCode).toBe(4);
    expect(fs.readFileSync(oldFile, "utf8")).toBe(renamed.saved);
    // The copy made from the text before the save is gone.
    expect(fs.existsSync(newFile)).toBe(false);

    // Its undo log would refuse the next command.
    fs.rmSync(path.join(root, UNDO_LOG));
    const file = path.join(root, "worldbuilding", "factions", "guard.md");
    const removed = withSave(path.join(root, "worldbuilding", "artifacts", "seal.md"), file, () => removeEntity(root, { kind: "faction", id: "guard" }));
    expect(removed.error.message).toBe("worldbuilding/factions/guard.md changed on disk while story was deleting it, so it was left as it is");
    expect(removed.error.hint).toBe("Some files were already updated: fix the problem and run the same command again to finish");
    expect(fs.readFileSync(file, "utf8")).toBe(removed.saved);
  });

  test("move keeps a save made at either path, and a rerun takes the save along", () => {
    const root = newProject();
    place(root, { kind: "chapter", name: "One" });
    place(root, { kind: "scene", name: "Opening", chapter: "chapter-01" });
    const oldFile = path.join(root, "chapters", "chapter-01.md");
    const newFile = path.join(root, "chapters", "chapter-03.md");
    const move = () => moveEntity(root, { kind: "chapter", id: "chapter-01", number: "3" });

    // A file made at the new path is never replaced.
    const taken = whileWriting(newFile, () => fs.writeFileSync(newFile, "Mine.\n"));
    try {
      expect(move).toThrow("chapters/chapter-03.md changed on disk while story was updating it, so it was left as it is");
    } finally {
      taken.mockRestore();
    }
    expect(fs.readFileSync(newFile, "utf8")).toBe("Mine.\n");
    expect(fs.existsSync(oldFile)).toBe(true);
    fs.rmSync(newFile);

    // A save while the move planned, after it read the chapter: the scan
    // reads the chapter, then move reads it for its frontmatter, and the
    // save lands as the reference plan reads its first other file.
    const planned = `${fs.readFileSync(oldFile, "utf8")}\nSaved while planning.\n`;
    const open = fs.openSync;
    let reads = 0;
    let pending = true;
    const spy = spyOn(fs, "openSync").mockImplementation((file, flags, ...rest) => {
      if (flags !== "wx" && file === oldFile) {
        reads += 1;
      } else if (flags !== "wx" && reads === 2 && pending && String(file).endsWith(".md")) {
        pending = false;
        fs.writeFileSync(oldFile, planned);
      }
      return open(file, flags, ...rest);
    });
    try {
      expect(move).toThrow("chapters/chapter-01.md changed on disk while story was deleting it, so it was left as it is");
    } finally {
      spy.mockRestore();
    }
    expect(pending).toBe(false);
    expect(fs.readFileSync(oldFile, "utf8")).toBe(planned);
    expect(fs.existsSync(newFile)).toBe(false);

    const { error, saved } = withSave(newFile, oldFile, move);
    expect(error.message).toBe("chapters/chapter-01.md changed on disk while story was deleting it, so it was left as it is, and the copy written at chapters/chapter-03.md was removed");
    // The run before stopped too, so a note follows that it was put back.
    expect(error.hint).toStartWith("Run the same command again to finish with the change");
    expect(fs.readFileSync(oldFile, "utf8")).toBe(saved);
    expect(fs.existsSync(newFile)).toBe(false);
    move();
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(read(root, "chapters", "chapter-03.md")).toContain("Saved meanwhile.");
    expect(listDir(root, "scenes")).toEqual(["_index.md", "chapter-03-scene-01.md"]);
  });
});

describe("interrupted renames (#181, #192, #579)", () => {
  const MARKER = ".story-rename.tmp";

  // Runs a rename that is killed once it has deleted the old file, at the
  // first write to `target` (a registry the reindex rewrites) or, for the
  // marker, at its delete. The project loses its undo log, as a story from
  // before the log left it: then the marker resumes the rename (see
  // stoppedAtRemove). `beforeLogGoes` runs while the log is still there.
  function killedAfterDelete(oldFile, target, run, beforeLogGoes = () => {}) {
    const root = path.resolve(oldFile, "..", "..");
    const { renameSync, rmSync } = fs;
    const kill = (file) => {
      if (!fs.existsSync(oldFile) && path.resolve(String(file)) === path.join(root, target)) {
        throw new Error("killed");
      }
    };
    fs.renameSync = (from, to) => {
      kill(to);
      return renameSync(from, to);
    };
    fs.rmSync = (file, options) => {
      kill(file);
      return rmSync(file, options);
    };
    try {
      expect(run).toThrow("killed");
    } finally {
      fs.renameSync = renameSync;
      fs.rmSync = rmSync;
    }
    expect(fs.existsSync(path.join(root, MARKER))).toBe(true);
    beforeLogGoes();
    fs.rmSync(path.join(root, UNDO_LOG));
  }

  test("a rename killed at any write after deleting the old file is finished by a rerun, once", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Mara Quill" });
    place(root, { kind: "chapter", name: "One", number: 1, character: "mara-quill", pov: "mara-quill" });
    reindexProject(root);
    // Each step renames her again; the last keeps the name, so its reindex
    // has nothing to rewrite.
    for (const [target, id, name, newId] of [
      ["characters/_index.md", "mara-quill", "Mara Tide", "mara-tide"],
      ["chapters/_index.md", "mara-tide", "Mara Vell", "mara-vell"],
      [MARKER, "mara-vell", "Mara Vell", "mara"]
    ]) {
      const rename = () => renameEntity(root, { kind: "character", id, name, newId });
      killedAfterDelete(path.join(root, "characters", `${id}.md`), target, rename);
      expect(rename()).toMatchObject({ id: newId, resumed: true, warnings: [] });
      expect(read(root, "characters", "_index.md")).toContain(`| ${name} | supporting | alive | [${newId}](${newId}.md) |`);
      expect(read(root, "chapters", "_index.md")).toContain(`| 1 | One | ${newId} |`);
      expect(fs.existsSync(path.join(root, MARKER))).toBe(false);
      expect(fs.existsSync(path.join(root, UNDO_LOG))).toBe(false);
      // Finished, so a rerun is refused.
      expect(rename).toThrow(`character ${id} does not exist`);
    }

    // A file no reindex listed, through the CLI.
    writeMarkdown(path.join(root, "characters", "ilse.md"), "name: Ilse\nrole: supporting\nstatus: alive", "# Ilse\n");
    const argv = ["rename", "character", "ilse", "Ilse Varrow", "--path", root];
    killedAfterDelete(path.join(root, "characters", "ilse.md"), "characters/_index.md", () => renameEntity(root, { kind: "character", id: "ilse", name: "Ilse Varrow" }));
    expect(read(root, "characters", "_index.md")).not.toContain("ilse");
    // The preview's copy of the project holds the marker too.
    expect(invoke(path.dirname(root), [...argv, "--dry-run"])).toEqual({ code: 0, out: "delete  .story-rename.tmp\nupdate  characters/_index.md\nDry run: story rename would make 2 changes; nothing was written\n", err: "" });
    expect(fs.existsSync(path.join(root, MARKER))).toBe(true);
    const resumed = invoke(path.dirname(root), argv);
    expect(resumed.out).toContain("Finished an interrupted rename of character ilse to ilse-varrow");
    expect(resumed).toMatchObject({ code: 0, err: "" });
    expect(read(root, "characters", "_index.md")).toContain("| Ilse Varrow | supporting | alive | [ilse-varrow](ilse-varrow.md) |");
  });

  test("rename, a resumed rename, and remove say which mentions they left on an id a character and an artifact share", () => {
    const root = newProject();
    const handMade = () => writeMarkdown(path.join(root, "characters", "blackened-crown.md"), "name: Blackened Crown\nrole: supporting\nstatus: alive", "# Blackened Crown\n");
    const left = (action, fix) => `references to blackened-crown in chapters/chapter-01.md (mentions) could mean the character or artifact blackened-crown, and ${action} left them alone, so they now name the artifact: ${fix}`;
    place(root, { kind: "artifact", name: "Blackened Crown" });
    handMade();
    // Nothing references the shared id yet, so there is nothing to warn about.
    expect(renameEntity(root, { kind: "character", id: "blackened-crown", name: "Crown Knight" }).warnings).toEqual([]);

    // A resumed rename gives the warning the killed run never printed, as
    // does one its undo log puts back and makes again (#604).
    handMade();
    place(root, { kind: "chapter", name: "One", number: 1, mention: "blackened-crown" });
    const rename = (at = root) => renameEntity(at, { kind: "character", id: "blackened-crown", name: "Dark Knight" });
    const warning = {
      code: "ambiguous-references",
      message: left("rename", "change any that meant the character to dark-knight"),
      file: "chapters/chapter-01.md",
      chapter: null
    };
    const logged = path.join(path.dirname(root), "logged");
    killedAfterDelete(path.join(root, "characters", "blackened-crown.md"), MARKER, rename, () => fs.cpSync(root, logged, { recursive: true }));
    expect(rename()).toMatchObject({ resumed: true, warnings: [warning] });
    expect(read(root, "chapters", "chapter-01.md")).toContain("mentions:\n  - blackened-crown\n");
    expect(rename(logged)).toMatchObject({ undone: { command: "story rename character blackened-crown 'Dark Knight'" }, warnings: [warning] });

    handMade();
    const removed = removeEntity(root, { kind: "character", id: "blackened-crown" });
    expect(read(root, "chapters", "chapter-01.md")).toContain("mentions:\n  - blackened-crown\n");
    expect(removed.warnings.filter((finding) => finding.code === "ambiguous-references").map((finding) => finding.message)).toEqual([
      left("remove", "delete any that meant the character")
    ]);
  });

  test("a rename stopped before deleting the old file, with some or all references rewritten, can be rerun", () => {
    const root = newProject();
    place(root, { kind: "location", name: "Port" });
    place(root, { kind: "character", name: "Mara Quill", location: "port" });
    place(root, { kind: "chapter", name: "One", number: 1, character: "mara-quill" });
    place(root, { kind: "chapter", name: "Two", number: 2, character: "mara-quill" });
    // A kill while references are rewritten leaves the entity file in place
    // (it moves last), with some references already on the new id.
    edit(root, "chapters/chapter-01.md", "mara-quill", "mara-tide");
    expect(renameEntity(root, { kind: "character", id: "mara-quill", name: "Mara Tide" }).id).toBe("mara-tide");
    expect(messages(validateLinks(root).errors)).toEqual([]);

    const rename = () => renameEntity(root, { kind: "character", id: "mara-tide", name: "Mara Quill" });
    stoppedAtRemove(root, /mara-tide\.md$/, rename);
    expect(listDir(root, "characters")).toEqual(["_index.md", "mara-quill.md", "mara-tide.md"]);
    expect(rename().id).toBe("mara-quill");
    expect(listDir(root, "characters")).toEqual(["_index.md", "mara-quill.md"]);
    expect(messages(validateLinks(root).errors)).toEqual([]);
  });
});

describe("write preflight (#198)", () => {
  // An arc and a chapter that name ilya-venn; a rename writes the chapter first.
  const venn = sharedProject((root) => {
    place(root, { kind: "character", name: "Ilya Venn" });
    place(root, { kind: "chapter", name: "One", character: "ilya-venn" });
    place(root, { kind: "arc", name: "The Drowned Witness", character: "ilya-venn" });
    reindexProject(root);
  });

  test.skipIf(CHMOD_IGNORED)("rename refuses before any write when a file it must rewrite is read-only", () => {
    const root = venn();
    const arc = path.join(root, "plot", "arcs", "the-drowned-witness.md");
    fs.chmodSync(arc, 0o444);
    const before = snapshot(root);
    const result = invoke(root, ["rename", "character", "ilya-venn", "Zed Quill"]);
    expect(result.code).toBe(4);
    expect(result.err).toBe("Cannot write to plot/arcs/the-drowned-witness.md (permission denied); nothing was changed. Fix it and run the command again\n");
    expect(snapshot(root)).toEqual(before);
  });

  test("a write that fails partway says the same command finishes the job", () => {
    const root = venn();
    const original = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (String(to).endsWith("the-drowned-witness.md")) {
        throw Object.assign(new Error("EIO"), { code: "EIO" });
      }
      return original(from, to);
    };
    let result;
    try {
      result = invoke(root, ["rename", "character", "ilya-venn", "Zed Quill"]);
    } finally {
      fs.renameSync = original;
    }
    expect(result.code).toBe(4);
    expect(result.err).toContain("an input/output error. Some files were already updated: fix the problem and run the same command again to finish");
    const rerun = invoke(root, ["rename", "character", "ilya-venn", "Zed Quill"]);
    expect(rerun.code).toBe(0);
    // It puts back what the stopped run changed, then renames (#604).
    expect(rerun.err).toMatch(/^note: story rename character ilya-venn 'Zed Quill' stopped part way, so this first put back the \d+ files it had changed\n$/);
    expect(messages(validateLinks(root).errors)).toEqual([]);
  });

  test.skipIf(CHMOD_IGNORED)("move and remove check the files and folders they write into", () => {
    const root = newProject();
    place(root, { kind: "chapter", name: "One" });
    place(root, { kind: "chapter", name: "Two" });
    place(root, { kind: "scene", name: "Opening", chapter: "chapter-01" });
    const before = snapshot(root);
    const scenes = path.join(root, "scenes");
    const second = path.join(root, "chapters", "chapter-02.md");
    fs.chmodSync(scenes, 0o555);
    try {
      expect(() => moveEntity(root, { kind: "chapter", id: "chapter-01", number: 3 })).toThrow("Cannot write to scenes/ (permission denied); nothing was changed");
      expect(() => removeEntity(root, { kind: "scene", id: "chapter-01-scene-01" })).toThrow("scenes/ (permission denied); nothing was changed");
    } finally {
      fs.chmodSync(scenes, 0o755);
    }
    // The chapter a scene moves to gains its cast.
    fs.chmodSync(second, 0o444);
    try {
      expect(() => moveEntity(root, { kind: "scene", id: "chapter-01-scene-01", chapter: "chapter-02" })).toThrow("Cannot write to chapters/chapter-02.md (permission denied)");
    } finally {
      fs.chmodSync(second, 0o644);
    }
    expect(snapshot(root)).toEqual(before);
  });

  test.skipIf(CHMOD_IGNORED)("wordcount --write refuses before it rewrites any chapter when a chapter or registry it must rewrite is read-only (#722, #724)", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Ann" });
    for (const number of [1, 2]) {
      writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: C${number}\nnumber: ${number}\nstatus: draft`, "## Chapter Text\n\nSome prose here.\n");
    }
    reindexProject(root);
    // The characters registry is planned first and is stale, so the plan
    // reaches it before the chapters registry, when that is read-only, refuses.
    edit(root, "characters/_index.md", "Ann", "Stale");
    edit(root, "chapters/_index.md", "| C1 |", "| Stale |");
    const before = snapshot(root);
    for (const [name, message] of [
      ["chapters/chapter-02.md", "Cannot write to chapters/chapter-02.md (permission denied); nothing was changed. Fix it and run the command again"],
      ["characters/_index.md", "Cannot write to characters/_index.md: permission denied"],
      ["chapters/_index.md", "Cannot write to chapters/_index.md: permission denied"]
    ]) {
      const file = path.join(root, name);
      fs.chmodSync(file, 0o444);
      try {
        const result = invoke(root, ["wordcount", "--write", "--json"]);
        expect(result.code).toBe(4);
        const { writes, diagnostics } = JSON.parse(result.out);
        expect(writes).toEqual([]);
        expect(messages(diagnostics)).toEqual([message]);
        expect(snapshot(root)).toEqual(before);
      } finally {
        fs.chmodSync(file, 0o644);
      }
    }
    expect(invoke(root, ["wordcount", "--write"]).code).toBe(0);
  });
});

describe("remove (#206, #103)", () => {
  test("remove scrubs references to an entity whose file is already gone", () => {
    const root = newProject();
    place(root, { kind: "character", name: "Edran Vale" });
    place(root, { kind: "chapter", name: "One", character: "edran-vale" });
    place(root, { kind: "arc", name: "The Fall", character: "edran-vale" });
    fs.rmSync(path.join(root, "characters", "edran-vale.md"));
    expect(validateLinks(root).ok).toBe(false);
    const result = invoke(root, ["remove", "character", "edran-vale"]);
    expect(result.code).toBe(0);
    expect(result.out).toBe("Removed references to character edran-vale: its file was already gone\n");
    expect(messages(validateLinks(root).errors)).toEqual([]);
    // Nothing left: the id is now simply unknown.
    expect(invoke(root, ["remove", "character", "edran-vale"]).err).toBe("character edran-vale does not exist\n");
  });

  test("remove lists body references, exemption patterns, and a current-chapter past the last chapter, and leaves them", () => {
    const root = newProject();
    for (const [kind, name] of [["chapter", "One"], ["chapter", "Two"], ["chapter", "Three"], ["arc", "Main"], ["character", "Bo"]]) {
      place(root, { kind, name });
    }
    edit(root, "continuity/state.md", "current-chapter: 0", "current-chapter: 2");
    // A clean remove prints no warnings, and chapter 2 is still there.
    expect(invoke(root, ["remove", "chapter", "chapter-03"])).toMatchObject({ code: 0, err: "" });

    append(root, "plot/timeline.md", "\n| Day 1 | x | main | chapter-02 |\n");
    append(root, "plot/arcs/main.md", "\nBeat: chapter-02. With [Bo](../../characters/bo.md).\n");
    append(root, "characters/_index.md", "\n## Notes\n\n- [Bo](bo.md)\n");
    fs.writeFileSync(path.join(root, "continuity", "exemptions.md"), "---\ntype: exemption-log\nstory: safety\nexemptions:\n  - pattern: \"chapters/chapter-02.md has POV bo\"\n    reason: \"On purpose\"\n---\n");

    const chapter = invoke(root, ["remove", "chapter", "chapter-02"]);
    expect(chapter.code).toBe(0);
    expect(chapter.err).toContain("warning: plot/arcs/main.md, plot/timeline.md still mention chapter chapter-02 in links or ids in the text, which remove does not change: edit them, then run story links");
    expect(chapter.err).toContain(`warning: continuity/exemptions.md has an entry naming chapter-02 (exemptions[0]), which no longer matches anything: pattern "chapters/chapter-02.md has POV bo". Delete or update it`);
    expect(chapter.err).toContain("warning: continuity/state.md current-chapter is still 2, but the highest chapter number is now 1, which story continuity reports as an error: set it to 1, and bring the state entries in line [leftover-references]\n");
    expect(read(root, "continuity", "state.md")).toContain("current-chapter: 2\n");

    const character = invoke(root, ["remove", "character", "bo"]);
    expect(character.code).toBe(0);
    expect(character.err).toContain("warning: characters/_index.md, plot/arcs/main.md still mention character bo in links in the text");
  });

  test("remove chapter refuses while scenes, died-in, or since name it, and walks back statuses (#163)", () => {
    const root = newProject();
    place(root, { kind: "chapter", name: "One", number: 1 });
    place(root, { kind: "chapter", name: "Two", number: 2 });
    place(root, { kind: "scene", name: "Dock", chapter: "chapter-01" });
    place(root, { kind: "clue", name: "Bell", planted: "chapter-01" });
    place(root, { kind: "promise", name: "Oath", planted: "chapter-01", payoff: "chapter-01", status: "paid-off" });
    place(root, { kind: "promise", name: "Debt", planted: "chapter-02", payoff: "chapter-01", status: "paid-off" });
    place(root, { kind: "question", name: "Who", introduced: "chapter-02", resolved: "chapter-01" });
    place(root, { kind: "character", name: "Bob" });
    const remove = () => removeEntity(root, { kind: "chapter", id: "chapter-01" });
    expect(remove).toThrow("chapter chapter-01 still has scenes: chapter-01-scene-01");
    removeEntity(root, { kind: "scene", id: "chapter-01-scene-01" });

    edit(root, "characters/bob.md", "status: alive", "status: deceased\ndied-in: chapter-01");
    edit(root, "continuity/state.md", "object-state: []", "object-state:\n  - artifact: key\n    since: chapter-01");
    const before = snapshot(root);
    expect(remove).toThrow("chapter chapter-01 is still named by died-in, since, learned-in, or a progression's from in characters/bob.md, continuity/state.md;");
    expect(snapshot(root)).toEqual(before);
    edit(root, "characters/bob.md", "died-in: chapter-01", "died-in: chapter-02");
    edit(root, "continuity/state.md", "\n  - artifact: key\n    since: chapter-01", " []");

    remove();
    expect(listDir(root, "chapters")).toEqual(["_index.md", "chapter-02.md"]);
    const project = scanProject(root);
    expect(project.clues[0].status).toBe("planned");
    expect(project.promises.map((promise) => [promise.id, promise.status])).toEqual([["debt", "planted"], ["oath", "planned"]]);
    expect(project.questions[0].status).toBe("open");
    expect(messages(validateProject(root).errors)).toEqual([]);
    expect(messages(checkProjectContinuity(root).errors)).toEqual([]);
  });
});

describe("move", () => {
  const book = sharedProject((root) => {
    place(root, { kind: "character", name: "Mara" });
    place(root, { kind: "character", name: "Edran" });
    place(root, { kind: "chapter", name: "One", number: 1, character: "mara" });
    place(root, { kind: "chapter", name: "Two", number: 2, character: "mara" });
    place(root, { kind: "scene", name: "Dock", chapter: "chapter-02", character: "edran" });
    place(root, { kind: "clue", name: "Ring", planted: "chapter-01", payoff: "chapter-02" });
    place(root, { kind: "question", name: "Who", introduced: "chapter-01", resolved: "chapter-02" });
    edit(root, "characters/mara.md", "status: alive", "status: deceased\ndied-in: chapter-02");
    edit(root, "characters/edran.md", "status: alive", "status: alive\ndied-in: chapter-01\nrevived-in: chapter-02");
    edit(root, "continuity/state.md", "current-chapter: 0", "current-chapter: 2");
    edit(root, "continuity/state.md", "knowledge-state: []", "knowledge-state:\n  - character: mara\n    knows: The ring is fake\n    learned-in: chapter-02");
    append(root, "plot/timeline.md", "\n- chapter-02: the dock (chapter-02-scene-01)\n");
  });

  test("id filters follow a chapter, its scenes and a separate scene renumbering", () => {
    const root = book();
    withQueries(root, [
      "  - name: second", "    kind: chapter", "    where: [id=chapter-02]",
      "  - name: dock", "    kind: scenes", "    where: [chapter=chapter-02, id!=chapter-02-scene-01]"
    ]);
    moveEntity(root, { kind: "chapter", id: "chapter-02", number: 3 });
    expect(queryFilters(root)).toEqual([["id=chapter-03"], ["chapter=chapter-03", "id!=chapter-03-scene-01"]]);
    moveEntity(root, { kind: "scene", id: "chapter-03-scene-01", scene: 4 });
    expect(queryFilters(root)[1]).toEqual(["chapter=chapter-03", "id!=chapter-03-scene-04"]);
  });

  test("move chapter renumbers files and every reference, and only those", () => {
    const root = book();
    const kept = unmanagedFiles(root, "chapter-02");
    // Links to its scene files.
    append(root, "characters/mara.md", "\nSee [the dock](../scenes/chapter-02-scene-01.md).\n");
    // The theme tracking table (#127).
    edit(root, "plot/_index.md", "| *No themes tracked yet* | | |", "| change | main | chapter-02 |");
    withQueries(root, ["  - name: opening", "    kind: scenes", "    where: [chapter=chapter-02]", "  - name: middle", "    kind: scenes", "    where: [chapter=chapter-01]"]);
    // Only the first heading outside comments, never the frontmatter (#578).
    edit(root, "chapters/chapter-02.md", "title: Two\n", "title: Two\n# Chapter 2: was the prologue\n");
    edit(root, "chapters/chapter-02.md", "# Chapter 2: Two\n", "<!--\n# Chapter 2: an old heading\n-->\n# Chapter 2: Two\n");
    edit(root, "chapters/chapter-02.md", "## Chapter Text\n", "## Chapter Text\n\n# Chapter 2: a heading in the text\n");
    // Longer words, and links to a prequel's chapter of the same number.
    const prequel = path.join(root, "..", "prequel");
    writeMarkdown(path.join(prequel, "story.md"), "title: Prequel\nprecedes: [../book]");
    writeMarkdown(path.join(prequel, "chapters", "chapter-02.md"), "title: Start\nnumber: 2\nstatus: draft");
    edit(root, "story.md", "title: Book", "title: Book\nfollows: [../prequel]");
    const other = [
      "[first]: ../../prequel/chapters/chapter-02.md",
      "[other]:",
      String.raw`  ../../prequel/chapters/chapter-02.md "The \"first\" crossing"`,
      "échapter-02 chapter-02é chapter-02\u0301 ١chapter-02 chapter-02-scene-01ß",
      // Ids links does not read either (#182).
      "- chapter-02-draft notes",
      "- chapter-02-scene-01b alt take",
      "- pre-chapter-02 backstory"
    ].join("\n");
    // Ids beside unspaced text, Korean particles and timeline labels.
    const unspaced = "第一幕はchapter-02で始まる。chapter-02에서\nฉากchapter-02จบ\n[Day 1]: chapter-02 opens at the docks.";
    append(root, "plot/timeline.md", `\n${other}\n[local]:\n  ../chapters/chapter-02.md\nSee chapter-02 and chapter-02-scene-01.\n${unspaced}\n`);
    expect(messages(validateLinks(root).errors)).toEqual([]);

    const result = invoke(path.dirname(root), ["move", "chapter", "chapter-02", "--number", "3", "--path", root]);
    expect(result.out).toContain("Moved chapter chapter-02 to chapter-03");
    expect(result.out).toContain("(with 1 scene)");
    // Nothing named chapter-03 before, so there is nothing to warn about.
    expect(result.err).toBe("");
    const project = scanProject(root);
    expect(project.chapters.map((chapter) => [chapter.id, chapter.number])).toEqual([["chapter-01", 1], ["chapter-03", 3]]);
    expect(project.scenes.map((scene) => [scene.id, scene.chapter])).toEqual([["chapter-03-scene-01", "chapter-03"]]);
    expect(project.clues[0].payoff).toBe("chapter-03");
    expect(project.questions[0].resolved).toBe("chapter-03");
    expect(project.characters.map((character) => [character.id, character.diedIn])).toEqual([["edran", "chapter-01"], ["mara", "chapter-03"]]);
    expect(read(root, "characters", "edran.md")).toContain("revived-in: chapter-03");
    const stateData = project.continuity.data;
    expect(stateData["current-chapter"]).toBe(3);
    expect(stateData["knowledge-state"][0]["learned-in"]).toBe("chapter-03");
    expect(read(root, "characters", "mara.md")).toContain("(../scenes/chapter-03-scene-01.md)");
    expect(read(root, "plot", "_index.md")).toContain("| change | main | chapter-03 |");
    expect(queryFilters(root)).toEqual([["chapter=chapter-03"], ["chapter=chapter-01"]]);
    const chapter = read(root, "chapters", "chapter-03.md");
    expect(chapter).toContain("\ntitle: Two\n# Chapter 2: was the prologue\n");
    expect(chapter).toContain("\n<!--\n# Chapter 2: an old heading\n-->\n# Chapter 3: Two\n");
    expect(chapter).toContain("\n# Chapter 2: a heading in the text\n");
    const timeline = read(root, "plot", "timeline.md");
    expect(timeline).toContain("- chapter-03: the dock (chapter-03-scene-01)");
    expect(timeline).toContain(`\n${other}\n[local]:\n  ../chapters/chapter-03.md\nSee chapter-03 and chapter-03-scene-01.\n${unspaced.replaceAll("chapter-02", "chapter-03")}\n`);
    kept();
    expect(messages(validateProject(root).errors)).toEqual([]);
    expect(messages(validateLinks(root).errors)).toEqual([]);
    expect(messages(checkProjectContinuity(root).errors)).toEqual([]);

    // links reads the same ids.
    append(root, "plot/timeline.md", `${unspaced}\n- chapter-03-scene-09 happens\n`);
    expect(messages(validateLinks(root).errors)).toEqual([...Array(4).fill("plot/timeline.md references missing chapter chapter-02"), "plot/timeline.md references missing scene chapter-03-scene-09"]);

    // The move above tested both dates. Clear them before merging the two
    // chapters, which cannot hold a death and revival together.
    edit(root, "characters/edran.md", "died-in: chapter-01\nrevived-in: chapter-03\n", "");
    mergeChapters(root, { id: "chapter-01", next: "chapter-03" });
    expect(queryFilters(root)).toEqual([["chapter=chapter-01"], ["chapter=chapter-01"]]);
  });

  test("move chapter renumbers a CRLF heading with no colon after a fenced one, and moves a body with no heading unchanged (#578)", () => {
    const root = book();
    const second = path.join(root, "chapters", "chapter-02.md");
    const fenced = "\n## Epigraph\n\n> The sea keeps nothing.\n\n```\n# Chapter 2: in a fence\n```\n\n";
    edit(root, "chapters/chapter-02.md", "\n# Chapter 2: Two\n", `${fenced}# Chapter 2\n`);
    fs.writeFileSync(second, fs.readFileSync(second, "utf8").replace(/\n/g, "\r\n"));
    moveEntity(root, { kind: "chapter", id: "chapter-02", number: 3 });
    expect(read(root, "chapters", "chapter-03.md")).toContain(`${fenced}# Chapter 3\n`.replace(/\n/g, "\r\n"));

    const first = path.join(root, "chapters", "chapter-01.md");
    const body = "\nJust prose.\n";
    fs.writeFileSync(first, fs.readFileSync(first, "utf8").replace(/\n---\n[\s\S]*$/, `\n---\n${body}`));
    moveEntity(root, { kind: "chapter", id: "chapter-01", number: 2 });
    expect(read(root, "chapters", "chapter-02.md")).toEndWith(`\n---\n${body}`);
  });

  test("move scene changes chapter and number and updates the chapter cast", () => {
    const root = book();
    moveEntity(root, { kind: "scene", id: "chapter-02-scene-01", chapter: "chapter-01" });
    let project = scanProject(root);
    expect(project.scenes.map((scene) => [scene.id, scene.chapter, scene.scene])).toEqual([["chapter-01-scene-01", "chapter-01", 1]]);
    expect(project.chapters[0].characters).toContain("edran");
    expect(read(root, "plot", "timeline.md")).toContain("(chapter-01-scene-01)");
    moveEntity(root, { kind: "scene", id: "chapter-01-scene-01", scene: 4 });
    project = scanProject(root);
    expect(project.scenes.map((scene) => scene.id)).toEqual(["chapter-01-scene-04"]);
    expect(messages(validateLinks(root).errors)).toEqual([]);
  });

  // #191, #193, #194.
  test("a chapter move stopped before it deletes the scenes, and again before the chapter, is finished by a rerun", () => {
    const root = book();
    const move = () => moveEntity(root, { kind: "chapter", id: "chapter-02", number: 5 });
    stoppedAtRemove(root, /chapter-02-scene-01\.md$/, move);
    expect(listDir(root, "scenes")).toEqual(["_index.md", "chapter-02-scene-01.md", "chapter-05-scene-01.md"]);
    stoppedAtRemove(root, /chapters[\\/]chapter-02\.md$/, move);
    // The old scene is already gone; the chapter is still there to rerun.
    expect(listDir(root, "scenes")).toEqual(["_index.md", "chapter-05-scene-01.md"]);
    expect(listDir(root, "chapters")).toEqual(["_index.md", "chapter-01.md", "chapter-02.md", "chapter-05.md"]);
    expect(move().id).toBe("chapter-05");
    expect(listDir(root, "chapters")).toEqual(["_index.md", "chapter-01.md", "chapter-05.md"]);
    expect(listDir(root, "scenes")).toEqual(["_index.md", "chapter-05-scene-01.md"]);
    expect(messages(validateLinks(root).errors)).toEqual([]);
  });

  test("rerunning move scene without --scene reuses the number the interrupted run took", () => {
    const root = book();
    stoppedAtRemove(root, /chapter-02-scene-01\.md$/, () => moveEntity(root, { kind: "scene", id: "chapter-02-scene-01", chapter: "chapter-01" }));
    expect(listDir(root, "scenes")).toEqual(["_index.md", "chapter-01-scene-01.md", "chapter-02-scene-01.md"]);
    // The cast is added before the old scene goes.
    expect(scanProject(root).chapters[0].characters).toContain("edran");
    const rerun = invoke(root, ["move", "scene", "chapter-02-scene-01", "--chapter", "chapter-01"]);
    expect(rerun.out).toContain("to chapter-01-scene-01");
    expect(listDir(root, "scenes")).toEqual(["_index.md", "chapter-01-scene-01.md"]);
    expect(messages(validateLinks(root).errors)).toEqual([]);
  });
});

test("remove refuses a revival chapter without changing the character or project", () => {
  const root = newProject();
  place(root, { kind: "chapter", name: "One", number: 1 });
  place(root, { kind: "chapter", name: "Two", number: 2 });
  place(root, { kind: "character", name: "Ann" });
  edit(root, "characters/ann.md", "status: alive", "status: alive\ndied-in: chapter-01\nrevived-in: chapter-02");
  const before = snapshot(root);
  const result = invoke(root, ["remove", "chapter", "chapter-02"]);
  expect(result.code).toBe(4);
  expect(result.err).toContain("revived-in");
  expect(result.err).toContain("characters/ann.md");
  expect(snapshot(root)).toEqual(before);
});
