import { describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { parseFrontmatter, stringifyFrontmatter } from "../src/frontmatter.js";
import * as scanFiles from "../src/scan-files.js";
import { checkProjectContinuity, validateLinks, validateProject } from "../src/story.js";
import { SCHEMA_PATH, buildSchemaDocument, validateAgainstSchema } from "../scripts/check-schema.js";
import { makeTempDir, REPEATS_LINUX_CI, reusableFixture } from "./helpers.js";

// story validate and schemas/story.schema.json check the same frontmatter,
// and have drifted apart before (#132). This test writes a valid project
// holding one of every entity, then, many times over, rewrites one field of
// one file with a generated value: a valid value from the examples, an enum
// value, a boundary number, a wrong type, an odd YAML scalar (0451, yes, ~,
// [TODO]), a list, or a list of mappings with one key changed; or it removes
// a required key or adds an unknown one. Each time, validate must reject the
// file exactly when the schema rejects that entity.
//
// A fixed seed runs in `bun run test`. To search further:
//   STORY_PROPERTY_RUNS=20000 STORY_PROPERTY_SEED=7 bun test test/validate-schema-property.test.js
// (the time limit grows with the run count).
// STORY_PROPERTY_SEED=random picks a seed and prints it, and
// STORY_PROPERTY_REPORT=<file> writes the disagreements found as JSON.

const repoRoot = path.resolve(import.meta.dir, "..");
const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8"));
// The suite's own seed is a quick pass; a seed someone names, such as the ones
// the CI properties job runs, gets four times the documents.
const RUNS = Number(process.env.STORY_PROPERTY_RUNS ?? (process.env.STORY_PROPERTY_SEED === undefined ? 200 : 800));
const SEED = process.env.STORY_PROPERTY_SEED === "random"
  ? Math.floor(Math.random() * 2 ** 31)
  : Number(process.env.STORY_PROPERTY_SEED ?? 20260928);

// Rules one side checks that the other cannot express, rules another
// command owns, and deliberate differences. Each names the kind and field
// mutated and the side that rejected; `match`, when set, must match each of
// that side's reasons, so an exception cannot hide a different
// disagreement on the same field.
//
// Dates need no exception: the schema's YYYY-MM-DD patterns are generated
// from the check validate runs, so they refuse 2024-13-45 and 2023-02-29
// too (#530). Nor do writing-mode: vertical and chapter-numerals: native:
// the base project sets no language, and the schema requires one for them.
// test/schema.test.js checks the generated language patterns for them
// against validate (#529); the test never sets language with those fields.

// List entries whose values validate reads as text or ids, and the key
// that holds them: any key, except in a route, where hours is a number and
// validate asks for quotes around a mode as the schema does.
const LIST_ENTRIES = [["character", "progressions"], ["location", "progressions"], ["faction", "progressions"], ["location", "routes", "to"], ["location", "distances", "to"], ["state", "character-state"], ["state", "object-state"], ["state", "knowledge-state"]];
const entryKey = (key = "[^.\\]]+") => `\\]\\.${key}`;

const EXCEPTIONS = [
  { kind: "chapter", field: "number", side: "validate", match: /^filename-number-mismatch/, reason: "the number must match the chapter's file name, which the schema never sees" },
  { kind: "scene", field: "chapter", side: "validate", match: /^filename-number-mismatch/, reason: "the chapter must match the scene's file name" },
  { kind: "scene", field: "scene", side: "validate", match: /^filename-number-mismatch/, reason: "the scene number must match the scene's file name" },
  { kind: "story", field: "isbn", side: "validate", match: /^invalid-isbn/, reason: "an ISBN's check digit is arithmetic, not a pattern" },
  { kind: "story", field: "cover", side: "validate", match: /^invalid-cover: story\.md cover .* (?:does not exist|is not a file|must be inside the project)$/, reason: "the cover file must exist on disk" },
  { kind: "story", field: "calendar", side: "validate", match: /^invalid-calendar: story\.md calendar (?:entry \d+ (?:must name exactly one of month, era, weekdays, or hours-per-day|first-weekday must be one of the weekdays|repeats (?:weekdays|hours-per-day)|weekdays needs at least one name)|needs at least one month entry|era .+ (?:counts backward, but only the first era may|needs years)|.+ appears more than once)/, reason: "a calendar entry must be exactly one kind, with months, unique names, and eras in a readable order, which needs counting and comparing across entries" },
  { kind: "story", field: "travel-modes", side: "validate", match: /^invalid-geography: story\.md travel-modes entry \d+ mode .+ appears more than once$/, reason: "a travel mode must be named once, ignoring case, which needs comparing across entries" },
  { kind: "story", field: "cli-defaults", side: "validate", match: /^invalid-cli-config/, reason: "a cli-defaults entry's other keys are flags, checked against the command and option registries" },
  { kind: "story", field: "severity", side: "validate", match: /^invalid-cli-config/, reason: "an unknown key in a severity entry is rejected, and the schema checker has no additionalProperties" },
  { kind: "story", field: "queries", side: "validate", match: /^invalid-query: story\.md query [a-z0-9-]+ (?:has [\w-]+(?:, [\w-]+)*: a query takes only name, kind, and where|where needs at least one filter, such as where: \[status=draft\])$/, reason: "an unknown key in a query is rejected, and so is an empty where; the schema checker has no additionalProperties, and the schema sets no minItems on where" },
  { kind: "story", field: "checks", side: "validate", match: /^invalid-check: story\.md check(?: [a-z0-9-]+|s\[\d+\]) (?:has [\w-]+(?:, [\w-]+)*: a check takes only id, kind, where, level, and message|message is longer than \d+ characters: keep it to a short phrase, such as has no hook|id is longer than \d+ characters: keep it to a short name, such as chapter-needs-hook)$/, reason: "an unknown key in a check is rejected, and so are a long message and a long id; the schema checker has no additionalProperties or maxLength" },
  { kind: "story", field: "build-style", side: "validate", match: /^invalid-build-style: story\.md build-style (?:key \S+ is not a style setting|sets \S+ more than once|css .* (?:does not exist|must be inside the project|is not|Refusing))/, reason: "an unknown or repeated build-style key is rejected, which the schema checker cannot express, and the css file must exist inside the project" },
  { kind: "character", field: "progressions", side: "validate", reason: "a progression's value is checked by the rules of the field it changes (a status enum), which depend on the entity kind" },
  { kind: "location", field: "progressions", side: "validate", reason: "as for character progressions" },
  { kind: "faction", field: "progressions", side: "validate", reason: "as for character progressions" },
  { kind: "exemptions", field: "exemptions", side: "validate", reason: "an exemption's code must carry the chapter or file it names, and a pattern or file must match the project, which depend on the finding codes and the project's files" },
  // validate reads an unquoted number in a list entry as the text or id it
  // spells, so all-digit ids work (#169); the schema asks for the quotes.
  ...LIST_ENTRIES.map(([kind, field, key]) => ({ kind, field, side: "schema", match: new RegExp(`${entryKey(key)}: expected string, got (?:integer|number|boolean)$`), reason: "validate reads an unquoted number or other scalar in a list entry as the text or id it spells (#169)" })),
  // Ids in list entries are references: links reports one that names no
  // entity (which covers one that is not kebab-case), validate only that
  // each is a single value.
  ...LIST_ENTRIES.map(([kind, field, key]) => ({ kind, field, side: "schema", match: new RegExp(`${entryKey(key)}: ".*" does not match \\^\\[a-z0-9\\]\\+`), reason: "an id in a list entry is a reference, which links checks against the project" })),
  // story continuity, not validate, requires the key that says whom or what
  // a state entry is about, and a knowledge-state entry's knows (#565).
  { kind: "state", field: "character-state", side: "schema", match: /: missing required character$/, reason: "story continuity reports a character-state entry with no character (state-missing-character)" },
  { kind: "state", field: "object-state", side: "schema", match: /: missing required artifact$/, reason: "story continuity reports an object-state entry with no artifact (state-missing-artifact)" },
  { kind: "state", field: "knowledge-state", side: "schema", match: /: missing required (?:character|knows)$/, reason: "story continuity reports a knowledge-state entry with no character or knows (state-missing-character, state-missing-knows)" }
];

const deref = (node) => (node?.$ref ? deref(node.$ref.slice(2).split("/").reduce((at, key) => at[key], schema)) : node ?? {});

// kind, file, the schema path its errors start with, and its schema. The
// state file's schema is the part of `continuity` built from it.
function kinds() {
  const state = { properties: Object.fromEntries(["current-chapter", "character-state", "object-state", "knowledge-state"].map((key) => [key, schema.properties.continuity.properties[key]])) };
  return [
    ["story", "story.md", "$.story", schema.properties.story],
    ["styleSheet", "style-sheet.md", "$.styleSheet", deref(schema.properties.styleSheet)],
    ["character", "characters/mara-quill.md", "$.characters[mara-quill]", schema.$defs.character],
    ["location", "worldbuilding/locations/the-mill.md", "$.worldbuilding.locations[the-mill]", schema.$defs.location],
    ["system", "worldbuilding/systems/tide-magic.md", "$.worldbuilding.systems[tide-magic]", schema.$defs.system],
    ["faction", "worldbuilding/factions/the-board.md", "$.worldbuilding.factions[the-board]", schema.$defs.faction],
    ["artifact", "worldbuilding/artifacts/brass-key.md", "$.worldbuilding.artifacts[brass-key]", schema.$defs.artifact],
    ["arc", "plot/arcs/the-key.md", "$.plot.arcs[the-key]", schema.$defs.arc],
    ["chapter", "chapters/chapter-01.md", "$.chapters[chapter-01]", schema.$defs.chapter],
    ["scene", "scenes/chapter-01-scene-01.md", "$.scenes[chapter-01-scene-01]", schema.$defs.scene],
    ["question", "continuity/questions/who-left-it.md", "$.continuity.questions[who-left-it]", schema.$defs.question],
    ["promise", "continuity/promises/the-chest.md", "$.continuity.promises[the-chest]", schema.$defs.promise],
    ["clue", "continuity/clues/muddy-boots.md", "$.continuity.clues[muddy-boots]", schema.$defs.clue],
    ["term", "glossary/terms/skerry.md", "$.glossary[skerry]", schema.$defs.term],
    ["matter", "matter/dedication.md", "$.matter[dedication]", schema.$defs.matter],
    ["research", "research/lighthouses.md", "$.research[lighthouses]", schema.$defs.research],
    ["state", "continuity/state.md", "$.continuity.", state],
    ["progress", "progress.md", "$.progressLog", deref(schema.properties.progressLog)],
    ["exemptions", "continuity/exemptions.md", "$.continuity.exemptions", { properties: { exemptions: schema.properties.continuity.properties.exemptions } }]
  ];
}

// A valid project with one of every entity, a progress log, and an
// exemptions log.
const copyProject = reusableFixture("story-property-", (cwd) => {
  const io = { cwd, stdout: { write() {} }, stderr: { write() {} } };
  const run = (...args) => {
    const code = runCli(args, io);
    if (code !== 0) {
      throw new Error(`story ${args.join(" ")} exited ${code}`);
    }
  };
  run("init", "Property Book", "--dir", "book");
  const root = path.join(cwd, "book");
  io.cwd = root;
  for (const args of [
    ["character", "Mara Quill", "--role", "protagonist"],
    ["location", "The Mill", "--type", "building"],
    ["system", "Tide Magic", "--type", "magic"],
    ["faction", "The Board", "--type", "guild"],
    ["artifact", "Brass Key", "--type", "object"],
    ["arc", "The Key", "--type", "main", "--character", "mara-quill"],
    ["chapter", "Opening", "--pov", "mara-quill"],
    ["scene", "Arrival", "--chapter", "chapter-01", "--pov", "mara-quill"],
    ["question", "Who Left It", "--introduced", "chapter-01"],
    ["promise", "The Chest", "--planted", "chapter-01"],
    ["clue", "Muddy Boots", "--planted", "chapter-01"],
    ["term", "Skerry"],
    ["matter", "Dedication"],
    ["research", "Lighthouses"]
  ]) {
    run("add", ...args);
  }
  run("progress", "--log", "--date", "2026-09-01");
  fs.writeFileSync(path.join(root, "continuity", "exemptions.md"), `${stringifyFrontmatter({
    type: "exemption-log",
    exemptions: [{ code: "clock-backward", chapter: "chapter-01", reason: "A flashback opens the book." }]
  })}# Exemptions\n`);
});

function baseProject() {
  return path.join(copyProject().copy, "book");
}

// Values from the example projects, per field name: realistic valid values,
// including lists of mappings (routes, progressions, choices).
// An example that does not parse throws, so the run fails; a skipped file
// would shrink the value pool without any failure (#773). Build output in a
// dist/ folder is gitignored and has no frontmatter, so it is not an example.
function exampleValues(examples = path.join(repoRoot, "examples")) {
  const values = {};
  for (const file of fs.readdirSync(examples, { recursive: true })) {
    if (!String(file).endsWith(".md") || String(file).split(/[\\/]/).includes("dist")) {
      continue;
    }
    const filePath = path.join(examples, file);
    const { data } = parseFrontmatter(fs.readFileSync(filePath, "utf8"), filePath);
    for (const [key, value] of Object.entries(data)) {
      (values[key] ??= []).push(value);
    }
  }
  return values;
}

// mulberry32: a small seeded generator, so a failure can be replayed.
function generator(seed) {
  let state = seed | 0;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { random, pick: (list) => list[Math.floor(random() * list.length)] };
}

// Raw YAML scalars, as a writer might type them: strings, numbers, odd
// scalars other YAML tools read as numbers, booleans, or null, empty and
// blank values, placeholders, and values with the shape of an id, chapter,
// date (real, impossible, or a leap day), or time.
const SCALARS = [
  "text", "Mara Quill", "\"quoted\"", "''", "\"\"", "\"  \"", "[TODO: fill in]",
  "0", "1", "-1", "3", "2.5", "-2.5", "100000", "0451", "1e3", ".5",
  "yes", "no", "true", "false", "~", "null", "[]",
  "mara-quill", "chapter-01", "chapter-99", "2024-01-05", "2024-13-45", "2024-02-29", "2023-02-29", "08:30", "25:61", "dawn"
];

function enumValues(property) {
  const resolved = deref(property);
  const values = [...(resolved.enum ?? []), ...(resolved.const !== undefined ? [resolved.const] : []), ...(deref(resolved.items).enum ?? [])];
  return values.map(String);
}

function yamlLines(key, value) {
  return stringifyFrontmatter({ [key]: value }).split("\n").slice(1, -3);
}

function generate(rng, key, property, examples) {
  const roll = rng.random();
  const known = examples[key];
  if (roll < 0.25 && known) {
    return { lines: yamlLines(key, rng.pick(known)), how: "example value" };
  }
  const enums = enumValues(property);
  if (roll < 0.35 && enums.length > 0) {
    return { lines: [`${key}: ${rng.pick(enums)}`], how: "enum value" };
  }
  if (roll < 0.7) {
    return { lines: [`${key}: ${rng.pick(SCALARS)}`], how: "scalar" };
  }
  if (roll < 0.85) {
    const items = Array.from({ length: 1 + Math.floor(rng.random() * 3) }, () => `  - ${rng.pick([...SCALARS.filter((value) => value !== "[]"), ...enums])}`);
    return { lines: [`${key}:`, ...items], how: "list" };
  }
  // A list of mappings: an example's first item with one key changed,
  // removed, or added.
  const base = known ? rng.pick(known) : null;
  if (Array.isArray(base) && base.length > 0 && base[0] !== null && typeof base[0] === "object") {
    const item = { ...base[0] };
    const subKey = rng.random() < 0.2 ? "unknown-key" : rng.pick(Object.keys(item));
    // Removing an item's only key would leave an empty mapping, which
    // frontmatter cannot write.
    if (subKey !== "unknown-key" && rng.random() < 0.2 && Object.keys(item).length > 1) {
      delete item[subKey];
    } else {
      item[subKey] = "@RAW@";
    }
    const value = rng.pick(SCALARS);
    return { lines: yamlLines(key, [item]).map((line) => line.replace(/"?@RAW@"?/, value)), how: "list of mappings" };
  }
  return { lines: [`${key}:`, `  - name: ${rng.pick(SCALARS)}`], how: "list of mappings" };
}

// The file with `key` replaced by `lines`, or removed when lines is null.
function withField(text, key, lines) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const kept = [];
  const source = match[1].split("\n");
  for (let index = 0; index < source.length; index += 1) {
    if (source[index].startsWith(`${key}:`)) {
      while (index + 1 < source.length && /^ {2}/.test(source[index + 1])) {
        index += 1;
      }
      continue;
    }
    kept.push(source[index]);
  }
  if (lines !== null) {
    kept.push(...lines);
  }
  return `---\n${kept.join("\n")}\n---\n${text.slice(match[0].length)}`;
}

// What `check` returns while `key` of one project file holds `lines`.
function withFieldSet(root, file, key, lines, check) {
  const target = path.join(root, file);
  const pristine = fs.readFileSync(target, "utf8");
  fs.writeFileSync(target, withField(pristine, key, lines));
  try {
    return check();
  } finally {
    fs.writeFileSync(target, pristine);
  }
}

// Reuse only unchanged Markdown reads. The scanner still derives the whole
// project afresh (including fields that depend on story.md), and both the
// scanner and validator read the changed file from disk as usual.
function projectValidator(root) {
  const cache = new Map();
  const readMarkdown = scanFiles.readMarkdown;
  return (target) => {
    const spy = spyOn(scanFiles, "readMarkdown").mockImplementation((file, base) => {
      if (base !== root || file === target) {
        return readMarkdown(file, base);
      }
      if (!cache.has(file)) {
        cache.set(file, readMarkdown(file, base));
      }
      return cache.get(file);
    });
    try {
      return validateProject(root);
    } finally {
      spy.mockRestore();
    }
  };
}

// The schema's errors for a project. validateAgainstSchema first walks the
// whole schema for keywords it cannot enforce, when the schema it is given is
// the root itself; a copy skips that walk, which takes longer than the check.
// The base project's test gives it the schema itself, so the walk runs once.
const unwalkedSchema = { ...schema };
function schemaErrorsIn(root) {
  return validateAgainstSchema(buildSchemaDocument(root), unwalkedSchema, schema);
}

function explained(kind, field, side, reasons) {
  return EXCEPTIONS.some((entry) => entry.kind === kind && entry.field === field && entry.side === side
    && (entry.match === undefined || reasons.every((reason) => entry.match.test(reason))));
}

describe("story validate and schemas/story.schema.json agree (#295)", () => {
  test("on the base project", () => {
    const root = baseProject();
    expect(validateProject(root).errors).toEqual([]);
    const document = buildSchemaDocument(root);
    expect(document.worldbuilding.artifacts.map((artifact) => artifact.id)).toEqual(["brass-key"]);
    expect(document.glossary.map((term) => term.id)).toEqual(["skerry"]);
    expect(validateAgainstSchema(document, schema)).toEqual([]);
  });

  test("an example that does not parse fails the run, whatever the parse error (#773)", () => {
    const cases = [
      ["no-frontmatter.md", "# No frontmatter here\n", "no-frontmatter.md is missing YAML frontmatter"],
      ["unclosed.md", "---\ntitle: Open\n", "unclosed.md has unclosed YAML frontmatter"],
      ["malformed.md", "---\nnumber: [1, 2\n---\n# Body\n", "Unsupported frontmatter line: number: [1, 2 (line 2)"]
    ];
    for (const [name, text, message] of cases) {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, name), text);
      expect(() => exampleValues(dir), name).toThrow(message);
    }
  });

  test("build output in a dist folder is not read as an example", () => {
    const dir = makeTempDir();
    fs.mkdirSync(path.join(dir, "dist"));
    fs.writeFileSync(path.join(dir, "dist", "book.md"), "# The Book\n\n<!-- Generated by story build. -->\n");
    fs.writeFileSync(path.join(dir, "chapter.md"), "---\ntitle: Real\n---\n# Body\n");
    expect(exampleValues(dir)).toEqual({ title: ["Real"] });
  });

  // Keep the suite’s 60s allowance for a small run; larger searches get extra
  // time.
  test.skipIf(REPEATS_LINUX_CI)(`on ${RUNS} generated documents (seed ${SEED})`, () => {
    if (process.env.STORY_PROPERTY_SEED === "random") {
      console.log(`validate-schema property seed: ${SEED}`);
    }
    const root = baseProject();
    const examples = exampleValues();
    const rng = generator(SEED);
    const table = kinds();
    const pristine = Object.fromEntries(table.map(([, file]) => [file, fs.readFileSync(path.join(root, file), "utf8")]));
    // Only one file changes at a time. Repeated examples and required-key
    // removals can give identical projects. Reuse the two raw verdicts,
    // but still check exceptions and record disagreements for every draw.
    const results = new Map(table.map(([, file]) => [file, new Map()]));
    const disagreements = [];
    const checked = new Set();
    const validateWithChange = projectValidator(root);

    for (let run = 0; run < RUNS; run += 1) {
      const [kind, file, prefix, definition] = rng.pick(table);
      const fields = Object.keys(definition.properties ?? {});
      const required = definition.required ?? [];
      const mode = rng.random();
      let field;
      let lines;
      let how;
      if (mode < 0.1 && required.length > 0) {
        field = rng.pick(required);
        lines = null;
        how = "removed";
      } else if (mode < 0.15 && kind !== "state" && kind !== "exemptions") {
        // The state file's other keys are not part of the schema document.
        field = rng.pick(["unknown-key", "Title", "notes"]);
        ({ lines, how } = generate(rng, field, {}, examples));
        how = `unknown key, ${how}`;
      } else {
        field = rng.pick(fields);
        ({ lines, how } = generate(rng, field, definition.properties[field], examples));
      }
      const text = withField(pristine[file], field, lines);
      const byText = results.get(file);
      if (!byText.has(text)) {
        try {
          // A file that does not parse is an error for both, and not a
          // question of rules.
          parseFrontmatter(text);
        } catch {
          continue;
        }
        const target = path.join(root, file);
        fs.writeFileSync(target, text);
        const validation = validateWithChange(target);
        // Compare the first case of each kind with an uncached scan.
        if (!checked.has(kind)) {
          expect(validation, file).toEqual(validateProject(root));
        }
        const validateErrors = validation.errors.filter((error) => error.file === file);
        const schemaErrors = schemaErrorsIn(root)
          .filter((error) => (kind === "state" ? /^\$\.continuity\.(?:current-chapter|character-state|object-state|knowledge-state)\b/.test(error) : error.startsWith(prefix)));
        fs.writeFileSync(target, pristine[file]);
        byText.set(text, { validateErrors, schemaErrors });
      }
      const { validateErrors, schemaErrors } = byText.get(text);
      checked.add(kind);

      const validateRejects = validateErrors.length > 0;
      const schemaRejects = schemaErrors.length > 0;
      if (validateRejects === schemaRejects) {
        continue;
      }
      const side = validateRejects ? "validate" : "schema";
      const reasons = validateRejects ? validateErrors.map((error) => `${error.code}: ${error.message}`) : schemaErrors;
      if (explained(kind, field, side, reasons)) {
        continue;
      }
      disagreements.push({
        kind,
        field,
        how,
        yaml: lines === null ? "(removed)" : lines.join("\n"),
        rejectedBy: side,
        reasons
      });
    }

    expect(checked.size).toBe(table.length);
    // One example per kind, field, and side is enough to act on.
    const unique = [...new Map(disagreements.map((entry) => [`${entry.kind}.${entry.field}.${entry.rejectedBy}`, entry])).values()];
    if (process.env.STORY_PROPERTY_REPORT) {
      fs.writeFileSync(process.env.STORY_PROPERTY_REPORT, `${JSON.stringify(unique, null, 2)}\n`);
    }
    expect(unique).toEqual([]);
  }, Math.max(60000, RUNS * 50));

  // A generated document seldom adds a key to a query or empties its where,
  // so these cases run the queries exception every time, and check that it
  // covers nothing the schema also rejects.
  test("the queries exception covers an unknown key and an empty where, and nothing else", () => {
    const root = baseProject();
    const pristine = fs.readFileSync(path.join(root, "story.md"), "utf8");
    const outcome = (lines) => {
      fs.writeFileSync(path.join(root, "story.md"), withField(pristine, "queries", lines));
      const reasons = validateProject(root).errors.filter((error) => error.file === "story.md").map((error) => `${error.code}: ${error.message}`);
      const schemaRejects = schemaErrorsIn(root).some((error) => error.startsWith("$.story"));
      return { rejected: reasons.length > 0, schemaRejects, explained: reasons.length > 0 && explained("story", "queries", "validate", reasons) };
    };
    const query = ["queries:", "  - name: drafts", "    kind: chapters"];
    expect(outcome([...query, "    where: [status=draft]"])).toEqual({ rejected: false, schemaRejects: false, explained: false });
    expect(outcome([...query, "    where: [status=draft]", "    notes: mine"])).toEqual({ rejected: true, schemaRejects: false, explained: true });
    expect(outcome([...query, "    where: []"])).toEqual({ rejected: true, schemaRejects: false, explained: true });
    for (const where of ["    where: status=draft", "    where: [3]", "    where: [\"status=\"]", "    where: [a b]"]) {
      expect(outcome([...query, where])).toEqual({ rejected: true, schemaRejects: true, explained: false });
    }
  });

  test("the checks exception covers an unknown key and a long message, and nothing else", () => {
    const root = baseProject();
    const pristine = fs.readFileSync(path.join(root, "story.md"), "utf8");
    const outcome = (lines) => {
      fs.writeFileSync(path.join(root, "story.md"), withField(pristine, "checks", lines));
      const reasons = validateProject(root).errors.filter((error) => error.file === "story.md").map((error) => `${error.code}: ${error.message}`);
      const schemaRejects = schemaErrorsIn(root).some((error) => error.startsWith("$.story"));
      return { rejected: reasons.length > 0, schemaRejects, explained: reasons.length > 0 && explained("story", "checks", "validate", reasons) };
    };
    const check = ["checks:", "  - id: needs-hook", "    kind: chapters", "    level: warning"];
    expect(outcome([...check, "    where: [status=draft]", "    message: has no hook"])).toEqual({ rejected: false, schemaRejects: false, explained: false });
    expect(outcome([...check, "    where: [status=draft]", "    message: has no hook", "    notes: mine"])).toEqual({ rejected: true, schemaRejects: false, explained: true });
    expect(outcome([...check, "    where: [status=draft]", `    message: ${"x".repeat(201)}`])).toEqual({ rejected: true, schemaRejects: false, explained: true });
    for (const lines of [["    where: []", "    message: x"], ["    where: status=draft", "    message: x"], ["    where: [\"status=\"]", "    message: x"], ["    where: [status=draft]", "    message: \" \""]]) {
      expect(outcome([...check, ...lines])).toEqual({ rejected: true, schemaRejects: true, explained: false });
    }
  });

  test("every exception still describes a real difference", () => {
    // An exception names a kind and a field the test mutates, so a renamed
    // field cannot leave a stale exception behind.
    const table = kinds();
    for (const exception of EXCEPTIONS) {
      const entry = table.find(([kind]) => kind === exception.kind);
      expect(entry, exception.kind).toBeDefined();
      expect(Object.keys(entry[3].properties ?? {}), `${exception.kind}.${exception.field}`).toContain(exception.field);
      expect(exception.reason.length).toBeGreaterThan(10);
    }
  });

  describe("the validate rules this test brought in line with the schema", () => {
    // Puts one field into a file of the project, returns the messages
    // validate reports for that file, and puts the file back.
    function errorsWith(root, file, key, lines) {
      return withFieldSet(root, file, key, lines, () => validateProject(root).errors.filter((error) => error.file === file).map((error) => error.message));
    }

    test("free-text fields take text, not a list", () => {
      const root = baseProject();
      expect(errorsWith(root, "characters/mara-quill.md", "lie", ["lie:", "  - one", "  - two"])).toEqual(["characters/mara-quill.md frontmatter field lie must be text, not a list"]);
      expect(errorsWith(root, "story.md", "premise", ["premise:", "  - a"])).toEqual(["story.md frontmatter field premise must be text, not a list"]);
    });

    test("a character's arc-type is change-positive, change-negative, or flat", () => {
      const root = baseProject();
      expect(errorsWith(root, "characters/mara-quill.md", "arc-type", ["arc-type: sideways"])).toEqual(["characters/mara-quill.md frontmatter field arc-type has unsupported value sideways"]);
      expect(errorsWith(root, "characters/mara-quill.md", "arc-type", ["arc-type: flat"])).toEqual([]);
    });

    test("population is a whole number or text", () => {
      const root = baseProject();
      const message = "worldbuilding/locations/the-mill.md frontmatter field population must be a whole number or text, such as 300 or \"about 300\"";
      expect(errorsWith(root, "worldbuilding/locations/the-mill.md", "population", ["population: 2.5"])).toEqual([message]);
      expect(errorsWith(root, "worldbuilding/locations/the-mill.md", "population", ["population: true"])).toEqual([message]);
      expect(errorsWith(root, "worldbuilding/locations/the-mill.md", "population", ["population: 300"])).toEqual([]);
      expect(errorsWith(root, "worldbuilding/locations/the-mill.md", "population", ["population: about 300"])).toEqual([]);
    });

    test("story.md lists hold non-empty text, and mice-threads is a list", () => {
      const root = baseProject();
      for (const field of ["themes", "contact", "authors", "keywords"]) {
        expect(errorsWith(root, "story.md", field, [`${field}:`, "  - \"\""])).toEqual([`story.md frontmatter field ${field} must contain only non-empty strings`]);
      }
      expect(errorsWith(root, "story.md", "contact", ["contact: me@example.com"])).toEqual(["story.md frontmatter field contact must be a list"]);
      expect(errorsWith(root, "plot/arcs/the-key.md", "mice-threads", ["mice-threads: event"])).toEqual(["plot/arcs/the-key.md frontmatter field mice-threads must be a list"]);
    });

    test("a state entry's documented keys hold one value, not a list", () => {
      const root = baseProject();
      expect(errorsWith(root, "continuity/state.md", "character-state", ["character-state:", "  - character: mara-quill", "    emotional: []"])).toEqual(["continuity/state.md character-state[0] emotional must be a single value, not a list"]);
      // An undocumented key stays free-form, as the schema leaves it.
      expect(errorsWith(root, "continuity/state.md", "character-state", ["character-state:", "  - character: mara-quill", "    mood-notes: []"])).toEqual([]);
    });
  });

  // Where the schema and the CLI disagreed in both directions (#565): each
  // rewrite returns the schema's errors under `prefix` and each command's
  // messages for the file.
  describe("the rules the schema and the CLI now share", () => {
    function findingsWith(root, file, key, lines, prefix) {
      const about = (findings) => findings.filter((finding) => finding.file === file).map((finding) => finding.message);
      return withFieldSet(root, file, key, lines, () => ({
        schema: schemaErrorsIn(root).filter((error) => error.startsWith(prefix)),
        validate: about(validateProject(root).errors),
        links: about(validateLinks(root).errors),
        continuity: about(checkProjectContinuity(root).errors)
      }));
    }

    test("a state entry names its character or artifact, and knowledge has knows, as story continuity requires", () => {
      const root = baseProject();
      const cases = [
        ["character-state", ["  - location: the-mill"], "character", "character-state[0] references missing character (unset)"],
        ["object-state", ["  - owner: mara-quill"], "artifact", "object-state[0] references missing artifact (unset)"],
        ["knowledge-state", ["  - knows: the tide turns at dusk"], "character", "knowledge-state[0] references missing character (unset)"],
        ["knowledge-state", ["  - character: mara-quill"], "knows", "knowledge-state[0] is missing knows"]
      ];
      for (const [list, entry, key, message] of cases) {
        const found = findingsWith(root, "continuity/state.md", list, [`${list}:`, ...entry], "$.continuity");
        expect(found.schema, `${list} without ${key}`).toEqual([`$.continuity.${list}[0]: missing required ${key}`]);
        expect(found.continuity, `${list} without ${key}`).toContain(`continuity/state.md ${message}`);
        // validate leaves these to story continuity on purpose.
        expect(found.validate, `${list} without ${key}`).toEqual([]);
      }
      const whole = findingsWith(root, "continuity/state.md", "knowledge-state", ["knowledge-state:", "  - character: mara-quill", "    knows: the tide turns at dusk"], "$.continuity");
      expect(whole.schema).toEqual([]);
      expect(whole.continuity).toEqual([]);
    });

    test("a route's mode is text for both", () => {
      const root = baseProject();
      const routes = (mode) => ["routes:", "  - to: the-mill", "    hours: 2", `    mode: ${mode}`];
      const number = findingsWith(root, "worldbuilding/locations/the-mill.md", "routes", routes("3"), "$.worldbuilding.locations[the-mill]");
      expect(number.schema).toEqual(["$.worldbuilding.locations[the-mill].routes[0].mode: expected string, got integer"]);
      expect(number.validate).toEqual(["worldbuilding/locations/the-mill.md route to the-mill mode must be text: quote it as mode: \"3\""]);
      const text = findingsWith(root, "worldbuilding/locations/the-mill.md", "routes", routes("ferry"), "$.worldbuilding.locations[the-mill]");
      expect(text.schema).toEqual([]);
      expect(text.validate).toEqual([]);
    });

    test("used-in is a list of text for both, and story links checks the chapters", () => {
      const root = baseProject();
      const named = findingsWith(root, "research/lighthouses.md", "used-in", ["used-in:", "  - Chapter One"], "$.research[lighthouses]");
      expect(named.schema).toEqual([]);
      expect(named.validate).toEqual([]);
      expect(named.links).toEqual(["research/lighthouses.md references chapter Chapter One which must be kebab-case"]);
      const empty = findingsWith(root, "research/lighthouses.md", "used-in", ["used-in:", "  - \"\""], "$.research[lighthouses]");
      expect(empty.schema).toEqual(["$.research[lighthouses].used-in[0]: \"\" does not match \\S"]);
      expect(empty.validate).toEqual(["research/lighthouses.md frontmatter field used-in must contain only non-empty strings"]);
    });
  });
});
