import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { err, warn } from "../src/findings.js";
import { createStoryProject, uniqueCheckFindings } from "../src/story.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { makeTempDir, memoryIo, reusableFixture, writeMarkdown } from "./helpers.js";

const schema = JSON.parse(fs.readFileSync(RESULT_SCHEMA_PATH, "utf8"));
const examplesRoot = path.resolve(import.meta.dir, "..", "examples");

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function invokeJson(cwd, argv) {
  const result = invoke(cwd, argv);
  expect(result.err).toBe("");
  const envelope = JSON.parse(result.out);
  expect(validateAgainstSchema(envelope, schema)).toEqual([]);
  expect(envelope.ok).toBe(result.code === 0);
  return { ...result, envelope };
}

const opening = reusableFixture("story-check-", (dir) => {
  const { root } = createStoryProject({ cwd: dir, title: "Check Run", force: false });
  expect(invoke(root, ["add", "chapter", "Opening"]).code).toBe(0);
  return path.basename(root);
});

// A project with one chapter, made as story add makes it: `fields` sets
// chapter frontmatter fields, written as YAML.
function project(fields = {}) {
  const { copy, value } = opening();
  const root = path.join(copy, value);
  const chapter = path.join(root, "chapters", "chapter-01.md");
  let text = fs.readFileSync(chapter, "utf8");
  for (const [key, field] of Object.entries(fields)) {
    text = text.replace(new RegExp(`^${key}: .*$`, "m"), `${key}: ${field}`);
  }
  fs.writeFileSync(chapter, text, "utf8");
  return root;
}

// The finding lines of a text run (error:, warning:, and dismissed:).
function findingLines(text) {
  return text.split("\n").filter((line) => /^(error|warning|dismissed): /.test(line));
}

function sweepProject(title = "Sweep") {
  const cwd = makeTempDir();
  return createStoryProject({ cwd, title }).root;
}

describe("story check", () => {
  test("passes a clean project and reports a warning without failing", () => {
    const root = project();
    const { code, err: stderr, out } = invoke(root, ["check"]);
    expect(code).toBe(0);
    expect(out).toBe("");
    expect(stderr).toBe("Checks passed: 0 errors, 1 warnings, 0 dismissed\nwarning: chapters/chapter-01.md has no machine-readable scene records [no-scene-records]\n");
  });

  test("fails on a reference only links catches, which validate passes", () => {
    const root = project({ pov: "nobody-here" });
    expect(invoke(root, ["validate"]).code).toBe(0);
    const { code, err: stderr } = invoke(root, ["check"]);
    expect(code).toBe(1);
    expect(stderr).toStartWith("Checks failed: 1 errors,");
    expect(stderr).toContain("error: chapters/chapter-01.md references missing POV character nobody-here\n");
    // continuity's warning about the same chapter is a different problem, so it stays.
    expect(stderr).toContain("[pov-not-in-cast]");
  });

  test("reports every finding of validate, links, and continuity, in that order", () => {
    // The examples with findings: errors and warnings, and a dismissed one.
    for (const name of ["the-unraveled-thread", "the-gull-rock-light"]) {
      const root = path.join(examplesRoot, name);
      const separate = ["validate", "links", "continuity"].map((command) => invoke(root, [command]));
      const check = invoke(root, ["check"]);
      const expected = new Set(separate.flatMap((run) => findingLines(run.err)));
      expect(expected.size).toBeGreaterThan(0);
      expect(new Set(findingLines(check.err))).toEqual(expected);
      expect(check.code).toBe(separate.some((run) => run.code === 1) ? 1 : 0);
    }
  });

  test("--json groups the findings by check, errors first in each, while the text puts every error first", () => {
    const root = project({ pov: "nobody-here" });
    const { envelope } = invokeJson(root, ["check", "--json"]);
    expect(envelope.diagnostics.map(({ check, severity, code }) => [check, severity, code])).toEqual([
      ["validate", "warning", "stale-registry"],
      ["validate", "warning", "no-scene-records"],
      ["links", "error", "missing-reference"],
      ["continuity", "warning", "pov-not-in-cast"]
    ]);
    expect(findingLines(invoke(root, ["check"]).err).map((line) => line.split(":")[0])).toEqual(["error", "warning", "warning", "warning"]);

    // Exercise all three severities within the same check.
    const copy = makeTempDir();
    fs.cpSync(path.join(examplesRoot, "the-unraveled-thread"), copy, { recursive: true });
    const story = path.join(copy, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^---\r?\n/, "---\nseverity:\n  - warning: promise-unpaid\n    level: off\n"));
    const findings = invokeJson(copy, ["check", "--json"]).envelope.diagnostics;
    const severities = findings.filter((entry) => entry.check === "continuity").map((entry) => entry.severity);
    expect(severities.join(" ")).toMatch(/^(error )+(warning )+dismissed$/);
  });

  test("an impossible date is the validate error, not also the continuity warning", () => {
    const root = project({ date: "2024-13-45" });
    expect(invoke(root, ["continuity"]).err).toContain("[malformed-date]");
    const { code, err: stderr } = invoke(root, ["check"]);
    expect(code).toBe(1);
    expect(stderr).toContain("error: chapters/chapter-01.md date must be a real YYYY-MM-DD calendar day, got 2024-13-45\n");
    expect(stderr).not.toContain("malformed-date");

    const { envelope } = invokeJson(root, ["check", "--json"]);
    expect(envelope.diagnostics.filter((entry) => entry.code === "invalid-date")).toEqual([
      expect.objectContaining({ severity: "error", check: "validate", file: "chapters/chapter-01.md" })
    ]);
    expect(envelope.diagnostics.some((entry) => entry.code === "malformed-date")).toBe(false);
    // data.checks is each check as its own command reports it.
    expect(envelope.data.checks.continuity.warnings).toBe(envelope.diagnostics.filter((entry) => entry.check === "continuity").length + 1);

    // report, next, and doctor --json list it once too.
    const report = invokeJson(root, ["report", "--json"]).envelope;
    expect(report.diagnostics.some((entry) => entry.code === "malformed-date")).toBe(false);
  });

  test("a malformed date that is not shaped like a day stays a continuity warning", () => {
    const root = project({ date: "midsummer" });
    const { code, err: stderr } = invoke(root, ["check"]);
    expect(code).toBe(0);
    expect(stderr).toContain("[malformed-date]");
  });

  test("a broken timeline has one diagnostic and one repair hint across validate and links", () => {
    const root = sweepProject();
    const file = "plot/timeline.md";
    const timeline = "---\r\ntype: timeline\r\ntitle: &map (line 2). Paris\r\nstory: sweep\r\n---\r\nA ship arrives.\r\n";
    fs.writeFileSync(path.join(root, file), timeline);
    const { code, envelope } = invokeJson(root, ["check", "--json"]);
    expect(code).toBe(1);
    expect(envelope.data.checks.validate.errors).toBe(1);
    expect(envelope.data.checks.links.errors).toBe(1);
    expect(envelope.data.errors).toBe(1);
    expect(envelope.diagnostics).toEqual([
      expect.objectContaining({ code: "unreadable-file", check: "validate", file, message: expect.stringContaining("repair the timeline by hand") })
    ]);
    expect(envelope.diagnostics[0].message).not.toContain("reindex");
    const gitlab = invoke(root, ["check", "--format", "gitlab"]);
    expect(findingLines(gitlab.err)).toHaveLength(1);
    expect(JSON.parse(gitlab.out)).toEqual([
      expect.objectContaining({ location: { path: file, lines: { begin: 3 } } })
    ]);
    expect(invoke(root, ["reindex"]).code).toBe(0);
    expect(fs.readFileSync(path.join(root, file), "utf8")).toBe(timeline);
    fs.writeFileSync(path.join(root, file), timeline.replace("&map (line 2). Paris", '"&map (line 2). Paris"'));
    expect(invoke(root, ["check"]).code).toBe(0);
  });

  test("chapter TODO locations agree across JSON and GitLab as the prose moves", () => {
    const root = project();
    const file = "chapters/chapter-01.md";
    const check = (padding, line) => {
      writeMarkdown(path.join(root, file), "number: 1\nstatus: draft", `## Chapter Text\n<!-- [TODO hidden] -->\n${padding}[TODO visible]`);
      const { envelope } = invokeJson(root, ["check", "--json"]);
      const todo = envelope.diagnostics.find((d) => d.code === "todo-markers");
      expect(todo.todoLine).toBe(line);
      expect(todo.locations).toBeUndefined();
      const preview = invokeJson(root, ["doctor", "--fix", "--dry-run", "--json"]).envelope;
      expect(preview.diagnostics.find((d) => d.code === "todo-markers").todoLine).toBeUndefined();
      const report = JSON.parse(invoke(root, ["check", "--format", "gitlab"]).out);
      const marker = report.find((entry) => entry.description.includes("[TODO marker"));
      expect(marker.location).toEqual({ path: file, lines: { begin: line } });
      return marker.fingerprint;
    };
    expect(check("", 7)).toBe(check("\n\n", 9));
  });

  test("lists a file that fails to parse once, under validate", () => {
    const root = project();
    fs.writeFileSync(path.join(root, "chapters", "chapter-02.md"), "No frontmatter here.\n", "utf8");
    const { code, envelope } = invokeJson(root, ["check", "--json"]);
    expect(code).toBe(1);
    const parseErrors = envelope.diagnostics.filter((entry) => entry.code === "unreadable-file");
    expect(parseErrors).toHaveLength(1);
    expect(parseErrors[0].check).toBe("validate");
    expect(envelope.data.errors).toBe(envelope.diagnostics.filter((entry) => entry.severity === "error").length);
    expect(envelope.data.checks.links.errors).toBeGreaterThan(0);
  });

  test("--strict reports each warning as an error and fails", () => {
    const root = project();
    const { code, err: stderr } = invoke(root, ["check", "--strict"]);
    expect(code).toBe(1);
    expect(stderr).toBe("Checks failed: 1 errors, 0 warnings, 0 dismissed\nerror: chapters/chapter-01.md has no machine-readable scene records [no-scene-records]\n");

    const { envelope } = invokeJson(root, ["check", "--strict", "--json"]);
    expect(envelope.ok).toBe(false);
    expect(envelope.data).toMatchObject({ errors: 1, warnings: 0, dismissed: 0, strict: true });
    expect(envelope.data.checks.validate).toEqual({ ok: true, errors: 0, warnings: 1, dismissed: 0 });
    expect(envelope.diagnostics[0]).toMatchObject({ severity: "error", code: "no-scene-records", check: "validate" });
  });

  test("--strict leaves a warning story.md severity turned off dismissed", () => {
    const root = project();
    const storyFile = path.join(root, "story.md");
    fs.writeFileSync(storyFile, fs.readFileSync(storyFile, "utf8").replace(/^---\n/, "---\nseverity:\n  - warning: no-scene-records\n    level: off\n"), "utf8");
    const { code, err: stderr } = invoke(root, ["check", "--strict"]);
    expect(code).toBe(0);
    expect(stderr).toStartWith("Checks passed: 0 errors, 0 warnings, 1 dismissed\n");
  });

  test("story.md severity promotes a warning, and cli-defaults can set --strict", () => {
    const root = project();
    const storyFile = path.join(root, "story.md");
    const original = fs.readFileSync(storyFile, "utf8");
    fs.writeFileSync(storyFile, original.replace(/^---\n/, "---\nseverity:\n  - warning: no-scene-records\n    level: error\n"), "utf8");
    expect(invoke(root, ["check"]).code).toBe(1);
    fs.writeFileSync(storyFile, original.replace(/^---\n/, "---\ncli-defaults:\n  - command: check\n    strict: true\n"), "utf8");
    expect(invoke(root, ["check"]).code).toBe(1);
    expect(invoke(root, ["check", "--strict=false"]).code).toBe(0);
  });

  test("refuses to run while story.md severity is invalid, as links does (#566)", () => {
    const root = project();
    const storyFile = path.join(root, "story.md");
    fs.writeFileSync(storyFile, fs.readFileSync(storyFile, "utf8").replace(/^---\n/, "---\nseverity:\n  - warning: not-a-code\n    level: error\n"), "utf8");
    expect(invoke(root, ["links"]).code).toBe(3);
    const { code, out, err: stderr } = invoke(root, ["check"]);
    expect(code).toBe(3);
    expect(out).toBe("");
    expect(stderr).toBe("Fix cli-defaults or severity in story.md before running story check (story validate lists every problem): story.md severity[0] names unknown warning not-a-code\n");
    const json = invokeJson(root, ["check", "--json"]);
    expect(json.code).toBe(3);
    expect(json.envelope.diagnostics).toEqual([expect.objectContaining({ code: "unusable-project", check: "check" })]);
    // validate, report, and next still run, and validate lists the problem.
    expect(invoke(root, ["validate"]).err).toContain("error: story.md severity[0] names unknown warning not-a-code");
    expect(invoke(root, ["report"]).code).toBe(0);
    expect(invoke(root, ["next"]).code).toBe(0);
  });

  test("refuses to run while a story.md cli-defaults entry is invalid (#566)", () => {
    const root = project();
    const storyFile = path.join(root, "story.md");
    fs.writeFileSync(storyFile, fs.readFileSync(storyFile, "utf8").replace(/^---\n/, "---\ncli-defaults:\n  - command: check\n    stirct: true\n"), "utf8");
    const { code, err: stderr } = invoke(root, ["check"]);
    expect(code).toBe(3);
    expect(stderr).toBe("Fix cli-defaults or severity in story.md before running story check (story validate lists every problem): story.md cli-defaults[0] sets stirct, which story check does not accept; did you mean strict?\n");
  });

  test("travel errors point to the arrival and the clock reference across a flashback", () => {
    const root = sweepProject();
    const chapter = "chapters/chapter-01.md";
    const arrival = "scenes/chapter-02-scene-02.md";
    writeMarkdown(path.join(root, chapter), 'number: 1\ndate: 2024-05-01\ntime: "10:00"', "# Start");
    writeMarkdown(path.join(root, "chapters/chapter-02.md"), "number: 2", "# Return");
    writeMarkdown(path.join(root, "scenes/chapter-02-scene-01.md"),
      'chapter: chapter-02\nscene: 1\ndate: 2020-01-01\ntime: "09:00"\nflashback-to: the war', "# Flashback");
    writeMarkdown(path.join(root, arrival),
      "chapter: chapter-02\nscene: 2\ndate: 2024-05-01\ntravel-hours: 4\ntime: morning", "# Arrival");
    for (const command of ["check", "continuity"]) {
      const { envelope } = invokeJson(root, [command, "--json"]);
      const error = envelope.diagnostics.find((d) => d.code === "travel-too-fast");
      expect(error.locations).toEqual([
        { file: arrival, field: "time", line: 6 },
        { file: chapter, field: "time", line: 4 }
      ]);
      expect(invoke(root, [command]).err).toContain(`${arrival}:6 (time), ${chapter}:4 (time)`);
    }
  });

  test("posthumous appearances point to the exact cast or POV and death fields", () => {
    const root = sweepProject();
    const death = { file: "characters/ann.md", field: "died-in", line: 5 };
    writeMarkdown(path.join(root, death.file), "name: Ann\nstatus: deceased\n# chapter-01\ndied-in: chapter-01", "# Ann");
    writeMarkdown(path.join(root, "chapters/chapter-01.md"), "number: 1\nstatus: draft", "## Chapter Text\n\nDeath.");
    const file = "chapters/chapter-02.md";
    const scene = "scenes/chapter-02-scene-01.md";
    writeMarkdown(path.join(root, scene), "chapter: chapter-02\nscene: 1\npov: ann", "# Scene");
    for (const [cast, line] of [["[bob, 'ann']", 5], ["\n  - bob\n  # ann\n  - 'ann'", 8]]) {
      writeMarkdown(path.join(root, file), `number: 2\nstatus: draft\ntitle: ann\ncharacters: ${cast}`, "## Chapter Text\n\nAnn.");
      const { envelope } = invokeJson(root, ["check", "--json"]);
      const errors = envelope.diagnostics.filter((d) => d.code === "posthumous-appearance");
      expect(errors.map((d) => d.locations)).toEqual([
        [{ file, field: "characters", line }, death],
        [{ file: scene, field: "pov", line: 4 }, death]
      ]);
      const continuity = invokeJson(root, ["continuity", "--json"]).envelope;
      expect(continuity.diagnostics.filter((d) => d.code === "posthumous-appearance")).toEqual(errors);
      const { err } = invoke(root, ["check"]);
      expect(err).toContain(`${file}:${line} (characters), characters/ann.md:5 (died-in)`);
      expect(err).toContain(`${scene}:4 (pov), characters/ann.md:5 (died-in)`);
    }
  });

  test("continuity exemptions dismiss findings as story continuity does", () => {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Check Run", force: false });
    writeMarkdown(path.join(root, "characters", "edran-vale.md"), "name: Edran Vale\nrole: supporting\nstatus: deceased\ndied-in: chapter-01", "# Edran\n");
    for (const number of [1, 2]) {
      writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: Chapter ${number}\nnumber: ${number}\ncharacters:\n  - edran-vale\nstatus: draft\nword-count: 0`, "## Chapter Text\n\nWords.\n");
    }
    expect(invoke(root, ["check"]).err).toContain("error: chapters/chapter-02.md lists edran-vale");
    writeMarkdown(path.join(root, "continuity", "exemptions.md"), 'type: exemption-log\nstory: check-run\nexemptions:\n  - pattern: "edran-vale"\n    reason: "Ghost scene"', "# Exemptions\n");
    const { envelope } = invokeJson(root, ["check", "--json"]);
    expect(envelope.diagnostics.find((entry) => entry.severity === "dismissed")).toMatchObject({ code: "posthumous-appearance", check: "continuity", exemption: "Ghost scene" });
    expect(envelope.diagnostics.find((entry) => entry.severity === "dismissed").locations).toEqual([
      { file: "chapters/chapter-02.md", line: 5, field: "characters" },
      { file: "characters/edran-vale.md", line: 5, field: "died-in" }
    ]);
    expect(envelope.diagnostics.some((entry) => entry.code === "posthumous-appearance" && entry.severity === "error")).toBe(false);
  });

  test("refuses a stray argument and reports a missing project", () => {
    const cwd = makeTempDir();
    expect(invoke(cwd, ["check", "a", "b"]).code).toBe(2);
    expect(invoke(cwd, ["check"]).code).toBe(3);
    const { code, envelope } = invokeJson(cwd, ["check", "--json"]);
    expect(code).toBe(3);
    expect(envelope.diagnostics[0]).toMatchObject({ code: "unusable-project", check: "check" });
  });
});

describe("uniqueCheckFindings", () => {
  test("keeps a repeated finding under its first check and drops a superseded one", () => {
    const parse = err("unreadable-file", "a.md is missing YAML frontmatter", "a.md");
    const checks = uniqueCheckFindings({
      validate: { ok: false, errors: [parse, err("invalid-date", "b.md date must be a real day", "b.md")], warnings: [] },
      links: { ok: false, errors: [parse], warnings: [], extra: 1 },
      continuity: {
        ok: true,
        errors: [],
        warnings: [warn("malformed-date", "Chapter 2 has malformed date", "b.md"), warn("malformed-date", "Chapter 3 has malformed date", "c.md")],
        dismissed: [{ finding: warn("malformed-date", "Chapter 2 has malformed date", "b.md"), reason: "x" }]
      }
    });
    expect(checks.validate.errors).toHaveLength(2);
    expect(checks.links).toEqual({ ok: false, errors: [], warnings: [], dismissed: [], extra: 1 });
    expect(checks.continuity.warnings.map((finding) => finding.file)).toEqual(["c.md"]);
    expect(checks.continuity.dismissed).toEqual([]);
  });
});

describe("reports and views", () => {
  test("report shows unset instead of undefined", () => {
    const root = sweepProject();
    fs.writeFileSync(path.join(root, "story.md"), "---\nschema-version: 2\n---\n# Story\n");
    const result = invoke(path.dirname(root), ["report", root]);
    expect(result.out).not.toContain("undefined");
    expect(result.out).toContain(`# ${path.basename(root)}`);
    expect(result.out).toContain("Status: unset");
  });
});
