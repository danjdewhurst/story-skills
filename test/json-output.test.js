import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { COMMANDS } from "../src/commands.js";
import { err, warn } from "../src/findings.js";
import { API_VERSION, diagnostic, diagnosticsFrom, failureDiagnostic, resultData, writeJsonResult } from "../src/json.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { makeTempDir, memoryIo, REPEATS_LINUX_CI, writeMarkdown } from "./helpers.js";

const schema = JSON.parse(fs.readFileSync(RESULT_SCHEMA_PATH, "utf8"));
const examplesRoot = path.resolve(import.meta.dir, "..", "examples");
const PATH_COMMANDS = ["validate", "links", "continuity", "check", "series", "next", "doctor", "report", "timeline", "prose", "voices", "pacing", "clues", "progress"];
// The commands to run on each example. The first book takes every command.
// Each other pair gives a shape of result the pairs above it do not: another
// language, verse, an empty list, a fraction, a status, or a dismissed
// finding.
const EXAMPLE_COMMANDS = {
  "the-unraveled-thread": PATH_COMMANDS,
  "the-left-luggage-office": ["progress", "next"],
  "the-last-ember": ["prose", "voices"],
  "kirimi-eki-no-wasuremono": ["timeline", "voices", "prose", "progress", "report", "pacing"],
  "bo-and-the-missing-moon": ["timeline", "voices", "pacing", "validate", "series", "clues", "next"],
  "the-fall-of-the-citadel": ["series", "report", "prose"],
  "salt-and-lantern": ["timeline", "continuity", "voices", "report", "pacing"],
  "tide-tables": ["continuity", "check", "progress"],
  "the-gull-rock-light": ["report", "continuity", "check"]
};

// `stdin`, when given, stands in for text piped to `story <command> -`.
function invoke(cwd, argv, stdin) {
  const io = memoryIo(cwd);
  if (stdin !== undefined) {
    io.readStdin = () => Buffer.from(stdin);
  }
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// Runs a --json command and checks the contract every result keeps: one
// JSON object on stdout, nothing on stderr, the schema, and ok matching the
// exit code.
function invokeJson(cwd, argv, stdin) {
  const result = invoke(cwd, argv, stdin);
  expect(result.err).toBe("");
  const envelope = JSON.parse(result.out);
  expect(validateAgainstSchema(envelope, schema)).toEqual([]);
  expect(envelope.apiVersion).toBe(API_VERSION);
  expect(envelope.ok).toBe(result.code === 0);
  return { ...result, envelope };
}

// A project of only a story.md, which every command but validate accepts.
function bareProject(title, fields = "") {
  const root = path.join(makeTempDir(), "book");
  writeMarkdown(path.join(root, "story.md"), `title: ${title}\nschema-version: 2\n${fields}`, `# ${title}\n`);
  return root;
}

function brokenProject() {
  const root = bareProject("Broken Json");
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), `
title: Opening
number: 1
status: draft
word-count: 0
characters:
  - nobody-here
`, "## Chapter Text\n\nShe felt the cold. She felt it again.\n");
  return root;
}

// Two drafted chapters with a cast and a knowledge entry, beside an outline
// and a verse chapter, which coverage leaves out.
function castProject() {
  const root = bareProject("Cast");
  writeMarkdown(path.join(root, "characters", "ada.md"), "name: Ada\nrole: protagonist", "# Ada");
  const fields = ["status: outline", "status: draft\nverse: true", "status: draft\npov: ada\nmentions: [ada]\ncharacters: [unknown]", "status: draft\npov: ada\ncharacters: [ada]"];
  fields.forEach((field, index) => {
    writeMarkdown(path.join(root, "chapters", `chapter-0${index + 1}.md`), `number: ${index + 1}\ntitle: Cast\n${field}`, "## Chapter Text\n\nWords.");
  });
  writeMarkdown(path.join(root, "continuity", "state.md"), "knowledge-state:\n  - character: ada\n    knows: The code is red\n    fact: code-colour\n    learned-in: chapter-04", "# State");
  return root;
}

function checkExamples(names) {
  for (const name of names) {
    for (const command of EXAMPLE_COMMANDS[name]) {
      const { envelope } = invokeJson(path.join(examplesRoot, name), [command, "--json"]);
      expect(envelope.command).toBe(command);
      expect(envelope.writes).toEqual([]);
    }
  }
}

describe("--json result envelope", () => {
  const [first, ...others] = Object.keys(EXAMPLE_COMMANDS);

  test("every --json command on an example matches the result schema", () => {
    checkExamples([first]);
  });

  // The same commands on other text: the shape of a result is no system's doing.
  test.skipIf(REPEATS_LINUX_CI)("the shapes only other examples give match the result schema", () => {
    checkExamples(others);
  });

  test("a title written as a bare number is text in every result, and validate still reports it", () => {
    const root = bareProject("Numbers");
    const files = {
      "chapters/chapter-01.md": "number: 1\nstatus: draft",
      "scenes/chapter-01-scene-01.md": "chapter: chapter-01\nscene: 1\nstatus: draft\ndate: 2024-01-01",
      "continuity/clues/key.md": "status: planted\nplanted: chapter-01",
      "continuity/questions/who.md": "status: open\nintroduced: chapter-01",
      "continuity/promises/box.md": "status: planted\nplanted: chapter-01"
    };
    for (const [file, fields] of Object.entries(files)) {
      writeMarkdown(path.join(root, file), `title: 1984\n${fields}`, "# 1984\n\n## Chapter Text\n\nWords.\n");
    }
    for (const argv of [["timeline"], ["prose"], ["clues"], ["report"], ["next"], ["list", "chapters"]]) {
      const { code, out } = invokeJson(root, [...argv, "--json"]);
      expect(code).toBe(0);
      expect(out).not.toMatch(/"title":\s*1984/);
    }
    const context = invokeJson(root, ["context", "chapter-01", "--json"]);
    expect(context.code).toBe(0);
    expect(context.envelope.data.target.title).toBe("1984");
    const { code, envelope } = invokeJson(root, ["validate", "--json"]);
    expect(code).toBe(1);
    const reported = envelope.diagnostics.filter((entry) => entry.code === "field-not-text").map((entry) => entry.file);
    expect(reported.sort()).toEqual(Object.keys(files).sort());
  });

  test("a failing check reports ok false, exits 1, and lists diagnostics with their file and check", () => {
    const root = brokenProject();
    const { code, envelope } = invokeJson(root, ["links", "--json"]);
    expect(code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.data.errors).toBeGreaterThan(0);
    const missing = envelope.diagnostics.find((entry) => entry.message.includes("nobody-here"));
    expect(missing).toMatchObject({ severity: "error", file: "chapters/chapter-01.md", code: "missing-reference", check: "links" });
    // The text output prints the same findings, so the two stay in step.
    expect(invoke(root, ["links"]).err).toContain(`error: ${missing.message}`);
  });

  test("report, next, and doctor exit 0 and name the check that raised each finding", () => {
    const root = brokenProject();
    for (const command of ["report", "next", "doctor"]) {
      const { code, envelope } = invokeJson(root, [command, "--json"]);
      expect(code).toBe(0);
      expect(envelope.data.checks.links).toMatchObject({ ok: false });
      expect(envelope.data.checks.links.errors).toBeGreaterThan(0);
      expect(envelope.diagnostics.some((entry) => entry.check === "links" && entry.code === "missing-reference" && entry.severity === "error")).toBe(true);
      expect(envelope.data.validation).toBeUndefined();
    }
    const { envelope } = invokeJson(root, ["report", "--json"]);
    // Unset story.md fields print as null rather than vanishing.
    expect(envelope.data.series).toBeNull();
    expect(envelope.data.actions.length).toBeGreaterThan(0);
  });

  test("report lists a parse error once, though every check reports it", () => {
    const root = brokenProject();
    fs.writeFileSync(path.join(root, "chapters", "chapter-02.md"), "No frontmatter here.\n", "utf8");
    const { envelope } = invokeJson(root, ["report", "--json"]);
    const parseErrors = envelope.diagnostics.filter((entry) => entry.message.includes("missing YAML frontmatter"));
    expect(parseErrors).toHaveLength(1);
    expect(parseErrors[0]).toMatchObject({ code: "unreadable-file", check: "validate", file: "chapters/chapter-02.md" });
    const keys = envelope.diagnostics.map((entry) => `${entry.severity} ${entry.message}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(envelope.data.checks.links.errors).toBeGreaterThan(0);
  });

  test("cast coverage excludes outlines, verse, unknown ids and off-page narrators", () => {
    const root = castProject();
    const { envelope } = invokeJson(root, ["continuity", "--json"]);
    expect(envelope.data.coverage.chapters).toEqual([{ id: "chapter-03", cast: [] }, { id: "chapter-04", cast: ["ada"] }]);
    expect(envelope.data.proseReview.targets.map(row => row.id)).toEqual(["chapter-03", "chapter-04"]);
    delete envelope.data.proseReview.targets[0].reason;
    expect(validateAgainstSchema(envelope, schema).length).toBeGreaterThan(0);
    expect(invokeJson(root, ["check", "--json"]).envelope.data.proseReview).toBeUndefined();
    expect(invoke(root, ["continuity"]).err).not.toContain("proseReview");
    expect(envelope.data.coverage.knowledge).toEqual([{ character: "ada", fact: "code-colour", learnedIn: "chapter-04" }]);
  });

  test("dismissed continuity findings carry their exemption", () => {
    const root = bareProject("Dismissed Json");
    writeMarkdown(path.join(root, "characters", "edran-vale.md"), "name: Edran Vale\nrole: supporting\nstatus: deceased\ndied-in: chapter-01", "# Edran\n");
    for (const number of [1, 2]) {
      writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: Chapter ${number}\nnumber: ${number}\ncharacters:\n  - edran-vale\nstatus: draft\nword-count: 0`, "## Chapter Text\n\nWords.\n");
    }
    writeMarkdown(path.join(root, "continuity", "exemptions.md"), 'type: exemption-log\nstory: dismissed-json\nexemptions:\n  - pattern: "edran-vale"\n    reason: "Ghost scene"', "# Exemptions\n");
    const { code, envelope } = invokeJson(root, ["continuity", "--json"]);
    expect(code).toBe(0);
    expect(envelope.data.dismissed).toBeGreaterThan(0);
    const dismissed = envelope.diagnostics.find((entry) => entry.severity === "dismissed");
    expect(dismissed).toMatchObject({ code: "posthumous-appearance", check: "continuity", file: "chapters/chapter-02.md", exemption: "Ghost scene" });
  });

  test("knowledge --json lists the entries, and a missing --at is a JSON usage error", () => {
    const root = path.join(examplesRoot, "the-last-ember");
    const { envelope } = invokeJson(root, ["knowledge", "kael-voss", "--at", "chapter-01", "--json"]);
    expect(envelope.data).toMatchObject({ character: "kael-voss", at: "chapter-01" });
    expect(envelope.data.entries).toEqual([
      { knows: "The tunnels from the Vale side reach the Whisper Gate into the High Keep", learnedIn: "", audience: "reader" }
    ]);

    const usage = invokeJson(root, ["knowledge", "sera-voss", "--json"]);
    expect(usage.code).toBe(2);
    expect(usage.envelope.data).toBeNull();
    expect(usage.envelope.diagnostics).toEqual([{ severity: "error", file: null, chapter: null, message: expect.stringContaining("Usage: story knowledge"), code: "usage-error", check: "knowledge" }]);
  });

  test("a failure after --json (unknown character, missing project) is a JSON result", () => {
    const root = path.join(examplesRoot, "the-last-ember");
    const unknown = invokeJson(root, ["knowledge", "nobody", "--at", "chapter-01", "--json"]);
    expect(unknown.code).toBe(2);
    expect(unknown.envelope.diagnostics[0].message).toBe("Unknown character nobody");

    const missing = invokeJson(makeTempDir(), ["validate", "--json"]);
    expect(missing.envelope).toMatchObject({ command: "validate", ok: false });
  });

  test("--json before the command still reports failures as JSON", () => {
    const root = bareProject("Json First");
    const missing = invokeJson(makeTempDir(), ["--json", "validate"]);
    expect(missing.envelope).toMatchObject({ command: "validate", ok: false, data: null });

    const afterPath = invokeJson(root, ["--path", root, "--json", "knowledge", "sera-voss"]);
    expect(afterPath.envelope.command).toBe("knowledge");
    expect(afterPath.envelope.diagnostics[0].message).toContain("Usage: story knowledge");

    const parseError = invokeJson(root, ["--json", "prose", "--jsn"]);
    expect(parseError.envelope.command).toBe("prose");
    expect(parseError.envelope.diagnostics[0].message).toContain("Unknown option --jsn");

    const extra = invokeJson(root, ["--json", "--", "validate", ".", "extra"]);
    expect(extra.envelope.diagnostics[0].message).toContain("Unexpected argument");

    const success = invokeJson(root, ["--json", "clues"]);
    expect(success.envelope).toMatchObject({ command: "clues", ok: true });
  });

  test("an option with no command is not mistaken for one", () => {
    const result = invoke(makeTempDir(), ["--json"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("Usage: story <command>");
  });

  test("usage and parse errors are JSON results when --json is on", () => {
    const root = path.join(examplesRoot, "the-last-ember");
    const extra = invokeJson(root, ["validate", ".", "extra", "--json"]);
    expect(extra.code).toBe(2);
    expect(extra.envelope.diagnostics[0].message).toContain("Unexpected argument");

    const unknownOption = invokeJson(root, ["prose", "--jsn", "--json=yes"]);
    expect(unknownOption.envelope.diagnostics[0].message).toContain("Unknown option --jsn");

    const badValue = invokeJson(root, ["pacing", "--json=maybe"]);
    expect(badValue.envelope.diagnostics[0].message).toContain('Unknown value "maybe" for --json');
  });

  test("knowledge without --at prints its usage as text without --json", () => {
    const result = invoke(path.join(examplesRoot, "the-last-ember"), ["knowledge", "sera-voss"]);
    expect(result.code).toBe(2);
    expect(result.err).toBe("Usage: story knowledge <character-id> --at <chapter-id> [--path <project>]\n");
  });

  test("--json=false, --json=off, and options after -- keep the text output", () => {
    const root = bareProject("Json Off");
    for (const argv of [["links", "--json=false"], ["links", "--json=off"], ["links", "--json", "--json=no"]]) {
      const result = invoke(root, argv);
      expect(result.code).toBe(0);
      expect(result.out).toBe("");
      expect(result.err).toContain("Links are valid");
    }
    const afterDashes = invoke(root, ["validate", "--", "--json"]);
    expect(afterDashes.out).toBe("");
    expect(afterDashes.err).toContain("is not a story project");
  });

  test("progress --log --json reports the file it wrote", () => {
    const root = bareProject("Logged Json");
    const { envelope } = invokeJson(root, ["progress", "--log", "--date", "2026-01-02", "--json"]);
    const file = path.join(root, "progress.md");
    expect(envelope.writes).toEqual([file]);
    expect(envelope.data.logged).toEqual({ file, date: "2026-01-02", words: 0, characterCount: null });
    expect(envelope.data).toMatchObject({ unit: "words", characterCount: null });
    expect(fs.existsSync(file)).toBe(true);
  });

  test("report, pacing, and progress --json for a book counted in characters match the schema", () => {
    const root = bareProject("Zh Json", "language: zh\ntarget-characters: 100");
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft\ntarget-characters: 20", "## Chapter Text\n\n你好，世界！她说。\n");
    writeMarkdown(path.join(root, "progress.md"), "type: progress-log\nsessions:\n  - date: 2026-01-01\n    words: 3", "# Progress Log\n");

    const progress = invokeJson(root, ["progress", "--log", "--date", "2026-01-02", "--json"]).envelope;
    expect(progress.data).toMatchObject({ unit: "characters", words: 6, characterCount: 9, target: 100, remaining: 91, sessions: 1 });
    expect(progress.data.logged).toMatchObject({ words: 6, characterCount: 9 });
    expect(progress.data.chapters).toEqual([{ id: "chapter-01", words: 6, characterCount: 9, target: 20, percent: 45 }]);
    expect(progress.data.lastSession).toEqual({ date: "2026-01-02", words: 6, characterCount: 9, since: 0 });
    expect(progress.diagnostics.map((entry) => entry.code)).toEqual(["session-without-characters"]);

    const pacing = invokeJson(root, ["pacing", "--json"]).envelope;
    expect(pacing.data).toMatchObject({ unit: "characters", medianWords: 6, medianCharacterCount: 9 });
    expect(pacing.data.rows[0]).toMatchObject({ words: 6, characterCount: 9 });

    const report = invokeJson(root, ["report", "--json"]).envelope;
    expect(report.data).toMatchObject({ unit: "characters", targetWords: null, targetCharacters: 100, counts: { words: 6, characterCount: 9 } });
    expect(report.data.chapters[0]).toMatchObject({ wordCount: 6, characterCount: 9 });

    const english = invokeJson(bareProject("En Json"), ["report", "--json"]).envelope;
    expect(english.data).toMatchObject({ unit: "words", targetCharacters: null, counts: { characterCount: null } });
  });

  test("prose --json with similar names and style-sheet spellings matches the schema", () => {
    const root = brokenProject();
    writeMarkdown(path.join(root, "characters", "mara-dole.md"), "name: Mara Dole\nrole: protagonist\nstatus: alive", "# Mara\n");
    writeMarkdown(path.join(root, "characters", "mary-vance.md"), "name: Mary Vance\nrole: supporting\nstatus: alive", "# Mary\n");
    writeMarkdown(path.join(root, "style-sheet.md"), "type: style-sheet\nstory: broken-json\npreferred:\n  - use: grey\n    avoid: gray", "# Style\n");
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Opening\nnumber: 1\nstatus: draft\nword-count: 0", "## Chapter Text\n\nThe gray sky fell. The gray sky fell. The gray sky fell.\n");
    const { envelope } = invokeJson(root, ["prose", "--json"]);
    expect(envelope.data.similarNames.map((pair) => pair.map((entry) => entry.id))).toEqual([["mara-dole", "mary-vance"]]);
    expect(envelope.data.chapters[0].analysis.variants).toEqual([{ use: "grey", avoid: "gray", source: "style sheet", count: 3 }]);
    expect(envelope.data.phrases.length).toBeGreaterThan(0);
  });

  test("prose - and voices - take --json, labelling the passage stdin", () => {
    const cwd = makeTempDir();
    const root = bareProject("Piped Json");
    writeMarkdown(path.join(root, "characters", "mara-quill.md"), "name: Mara Quill\nrole: supporting\nstatus: alive\nvoice-avoid:\n  - okay", "# Mara\n");
    writeMarkdown(path.join(root, "style-sheet.md"), "type: style-sheet\npreferred:\n  - use: grey\n    avoid: gray", "# Style Sheet\n");
    const passage = "She felt the gray door give. \"Okay, come in,\" Mara said.\n";

    const prose = invokeJson(cwd, ["prose", "-", "--path", root, "--json"], passage);
    expect(prose.code).toBe(0);
    expect(prose.envelope.data.chapters.map((chapter) => chapter.file)).toEqual(["stdin"]);
    expect(prose.envelope.data.chapters[0].analysis.filterWords).toEqual([{ word: "felt", count: 1 }]);
    expect(prose.envelope.data.chapters[0].analysis.phraseSentences).toBeUndefined();
    expect(prose.envelope.diagnostics.length).toBeGreaterThan(0);
    expect(prose.envelope.diagnostics.every((entry) => entry.file === "stdin")).toBe(true);

    const voices = invokeJson(cwd, ["voices", "-", "--json", "--path", root], passage);
    expect(voices.envelope.data.profiles.map((profile) => profile.id)).toEqual(["mara-quill"]);
    const avoided = voices.envelope.diagnostics.find((entry) => entry.message.includes("okay"));
    expect(avoided).toMatchObject({ severity: "warning", file: "stdin", code: "voice-avoid", check: "voices" });
    expect(avoided.message).toContain("stdin");

    // Without a project, prose still lints the passage.
    expect(invokeJson(makeTempDir(), ["--json", "prose", "-"], passage).envelope.ok).toBe(true);
  });

  test("a stdin error under --json is the JSON error result", () => {
    for (const command of ["prose", "voices"]) {
      const { code, envelope } = invokeJson(makeTempDir(), [command, "-", "--json"], "");
      expect(code).toBe(2);
      expect(envelope).toMatchObject({ command, ok: false, data: null });
      expect(envelope.diagnostics).toHaveLength(1);
      expect(envelope.diagnostics[0].severity).toBe("error");
    }
  });

  test("prose --json leaves out each chapter's tokenized sentences", () => {
    const { envelope } = invokeJson(brokenProject(), ["prose", "--json"]);
    expect(envelope.data.chapters[0].analysis.filterWords).toEqual([{ word: "felt", count: 2 }]);
    expect(envelope.data.chapters[0].analysis.phraseSentences).toBeUndefined();
  });

  test("every command takes --json, and its help lists it", () => {
    const cwd = makeTempDir();
    expect(invoke(cwd, ["--help"]).out).toContain("--json");
    // lsp speaks JSON-RPC on stdout already, so a result envelope there would
    // break the protocol.
    for (const command of COMMANDS.filter((entry) => entry.name !== "lsp")) {
      expect(command.options).toContain("json");
      expect(invoke(cwd, [command.name, "--help"]).out).toContain("--json");
    }
  });
});

describe("diagnostic files", () => {
  test("a finding about one chapter or clue names its file", () => {
    const root = bareProject("Filed");
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft\ndate: 2024-13-40", "## Chapter Text\n\nWords.\n");
    writeMarkdown(path.join(root, "continuity", "clues", "lost-key.md"), "title: Lost Key\nstatus: planted\nplanted: chapter-01", "# Lost Key\n");
    const find = (command, code) => invokeJson(root, [command, "--json"]).envelope.diagnostics.find((entry) => entry.code === code);
    expect(find("pacing", "pacing-no-hook").file).toBe("chapters/chapter-01.md");
    expect(find("clues", "clue-no-characters").file).toBe("continuity/clues/lost-key.md");
    expect(find("continuity", "malformed-date").file).toBe("chapters/chapter-01.md");
  });
});

describe("json helpers", () => {
  test("exit codes follow ok: 0 when it is true, else the failure's code", () => {
    const io = memoryIo(makeTempDir());
    expect(writeJsonResult(io, { command: "validate", ok: true, exitCode: 3 })).toBe(0);
    expect(writeJsonResult(io, { command: "validate", ok: false })).toBe(1);
    expect(writeJsonResult(io, { command: "validate", ok: false, exitCode: 4 })).toBe(4);
  });

  test("a diagnostic takes its code, file, and message from the finding", () => {
    expect(diagnostic("warning", warn("chapter-numbering-start", "Chapter numbering starts at 2, not 1"), "continuity"))
      .toEqual({ severity: "warning", file: null, chapter: null, message: "Chapter numbering starts at 2, not 1", code: "chapter-numbering-start", check: "continuity" });
    expect(diagnostic("warning", warn("clock-backward", "late", "a.md", "chapter-02"), "continuity").chapter).toBe("chapter-02");
    expect(diagnostic("error", err("unreadable-file", "story.md: bad yaml", "story.md"), "validate").file).toBe("story.md");
  });

  test("a failure is coded by its exit code", () => {
    expect([2, 3, 4, 1].map((exitCode) => failureDiagnostic("broke", exitCode, "links").code))
      .toEqual(["usage-error", "unusable-project", "write-refused", "command-failed"]);
    expect(failureDiagnostic("broke", 2, "links")).toEqual({ severity: "error", file: null, chapter: null, message: "broke", code: "usage-error", check: "links" });
  });

  test("diagnosticsFrom and resultData split a result", () => {
    const result = { ok: false, errors: [err("unreadable-file", "a.md broke", "a.md")], warnings: [warn("clock-backward", "b")], extra: 1 };
    expect(diagnosticsFrom(result, "x")).toEqual([
      { severity: "error", file: "a.md", chapter: null, message: "a.md broke", code: "unreadable-file", check: "x" },
      { severity: "warning", file: null, chapter: null, message: "b", code: "clock-backward", check: "x" }
    ]);
    const dismissed = { ok: true, errors: [], warnings: [], dismissed: [{ finding: warn("clock-backward", "c"), reason: "why", index: 2 }, { finding: warn("todo-markers", "d"), reason: "off", note: "off" }] };
    expect(diagnosticsFrom(dismissed, "x").map(({ exemption, exemptionIndex }) => ({ exemption, exemptionIndex }))).toEqual([
      { exemption: "why", exemptionIndex: 2 },
      { exemption: "off", exemptionIndex: null }
    ]);
    expect(diagnosticsFrom({}, "x")).toEqual([]);
    expect(resultData(result)).toEqual({ extra: 1 });
  });
});

describe("result.schema.json", () => {
  test("rejects data that does not match its command", () => {
    const envelope = { apiVersion: API_VERSION, command: "pacing", ok: true, data: { rows: "no" }, diagnostics: [], writes: [] };
    const errors = validateAgainstSchema(envelope, schema);
    expect(errors).toContain("$.data: missing required medianWords");
    expect(errors).toContain("$.data.rows: expected array, got string");
  });

  test("coverage has a typed cast and knowledge history on both check commands", () => {
    const root = castProject();
    for (const command of ["continuity", "check"]) {
      const { envelope } = invokeJson(root, [command, "--json"]);
      const coverage = envelope.data.coverage;
      delete coverage.knowledge[0].learnedIn;
      coverage.chapters[0].cast = 1;
      const errors = validateAgainstSchema(envelope, schema);
      expect(errors).toContain("$.data.coverage.knowledge[0]: missing required learnedIn");
      expect(errors).toContain("$.data.coverage.chapters[chapter-03].cast: expected array, got integer");
    }
  });

  test("data must be an object or null", () => {
    for (const data of ["text", [], 3]) {
      const envelope = { apiVersion: API_VERSION, command: "timeline", ok: true, data, diagnostics: [], writes: [] };
      expect(validateAgainstSchema(envelope, schema).length).toBeGreaterThan(0);
    }
  });

  test("an if without a then, or a then without an if, is refused", () => {
    expect(() => validateAgainstSchema(1, { if: { type: "integer" } })).toThrow("Schema if without then at #");
    expect(() => validateAgainstSchema(1, { allOf: [{ then: { type: "integer" } }] })).toThrow("Schema then without if at #/allOf/0");
  });

  test("a result without data must not be ok", () => {
    const envelope = { apiVersion: API_VERSION, command: "validate", ok: true, data: null, diagnostics: [], writes: [] };
    expect(validateAgainstSchema(envelope, schema)).toEqual(["$.ok: expected false, got true"]);
  });
});
