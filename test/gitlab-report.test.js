import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { reportGitlab } from "../src/check-formats.js";
import { runCli } from "../src/cli.js";
import { err, warn } from "../src/findings.js";
import { createStoryProject } from "../src/story.js";
import { makeTempDir, memoryIo, writeMarkdown } from "./helpers.js";

const examples = path.resolve(import.meta.dir, "..", "examples");
const thread = path.join(examples, "the-unraveled-thread");

function check(cwd, options = [], env = {}) {
  const io = memoryIo(cwd);
  io.env = env;
  const code = runCli(["check", ...options], io);
  return { code, out: io.output(), err: io.error() };
}

describe("story check --format gitlab", () => {
  const format = ["--format", "gitlab"];

  test("emits a Code Quality array on stdout even on failure, with the same text and exit code", () => {
    const plain = check(thread);
    const { code, err: stderr, out } = check(thread, format);
    expect(code).toBe(1);
    expect(code).toBe(plain.code);
    expect(stderr).toBe(plain.err);
    const report = JSON.parse(out);
    expect(report).toHaveLength(stderr.split("\n").filter((line) => /^(error|warning): /.test(line)).length);
    expect(report).toContainEqual({
      description: "lists edran-vale, who died in chapter-02; move posthumous appearances to mentions",
      check_name: "posthumous-appearance",
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      severity: "major",
      location: { path: "chapters/chapter-04.md", lines: { begin: 9 } }
    });
    expect(report).toContainEqual(expect.objectContaining({
      check_name: "pov-not-in-cast",
      severity: "minor",
      location: { path: "chapters/chapter-03.md", lines: { begin: 4 } }
    }));
    expect(new Set(report.map((item) => item.fingerprint)).size).toBe(report.length);
    expect(check(thread, format).out).toBe(out);
  });

  test("uses the checkout path even when invoked from a subdirectory, and ignores GitHub settings", () => {
    const summary = path.join(makeTempDir(), "summary.md");
    const { out } = check(thread, format, { CI_PROJECT_DIR: examples, GITHUB_WORKSPACE: thread, GITHUB_STEP_SUMMARY: summary });
    expect(JSON.parse(out)[0].location.path).toBe("the-unraveled-thread/chapters/chapter-04.md");
    expect(out).toBe(check(examples, ["the-unraveled-thread", ...format]).out);
    expect(fs.existsSync(summary)).toBe(false);
    // From an unrelated directory the project itself is the base.
    expect(check(makeTempDir(), [thread, ...format]).out).toBe(check(thread, format).out);
  });

  test("an empty or entirely dismissed report is an empty array, and --json still wins", () => {
    for (const name of ["tide-tables", "the-gull-rock-light"]) {
      const root = path.join(examples, name);
      const result = check(root, format);
      expect(result).toEqual({ ...check(root), code: 0, out: "[]\n" });
    }
    expect(check(thread, [...format, "--json"])).toEqual(check(thread, ["--json"]));
    const missing = check(makeTempDir(), format);
    expect(missing.code).toBe(3);
    expect(missing.out).toBe("");
  });

  test("a cast hint changes the description but not the fingerprint", () => {
    const root = createStoryProject({ cwd: makeTempDir(), title: "Cast" }).root;
    writeMarkdown(path.join(root, "chapters/chapter-01.md"), "title: One\nnumber: 1\ncharacters: [mera]");
    const row = () => JSON.parse(check(root, format).out).find(item => item.check_name === "missing-reference");
    const before = row();
    writeMarkdown(path.join(root, "characters/mara.md"), "name: Mara");
    const after = row();
    expect(after.description).toBe(before.description + "; did you mean mara?");
    expect(after.fingerprint).toBe(before.fingerprint);
  });

  test("a numeric location hint preserves leading zeros without changing the fingerprint", () => {
    const root = createStoryProject({ cwd: makeTempDir(), title: "Locations" }).root;
    const chapter = path.join(root, "chapters/chapter-01.md");
    const writeLocation = id => writeMarkdown(chapter, `title: One\nnumber: 1\nlocations: [${id}]`);
    writeLocation("00x");
    const row = () => JSON.parse(check(root, format).out).find(item => item.check_name === "missing-reference");
    const before = row();
    writeMarkdown(path.join(root, "worldbuilding/locations/007.md"), "name: Station");
    const after = row();
    expect(after.description).toBe(before.description + '; did you mean "007"?');
    expect(after.fingerprint).toBe(before.fingerprint);
    writeLocation('"007"');
    expect(row()).toBeUndefined();
  });

  test("fingerprints survive a moved line, a different runner and --strict, but distinguish books", () => {
    const first = JSON.parse(check(thread, format).out);
    const workspace = makeTempDir();
    const root = path.join(workspace, "Another book");
    fs.cpSync(thread, root, { recursive: true });
    const file = path.join(root, "chapters/chapter-04.md");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("characters:", "\ncharacters:"));
    const shifted = JSON.parse(check(root, [...format, "--strict"]).out);
    expect(shifted[0].location.lines.begin).toBe(10);
    expect(shifted.every((item) => item.severity === "major")).toBe(true);
    const keys = (rows) => rows.map((item) => item.fingerprint).sort();
    expect(keys(shifted)).toEqual(keys(first));
    const other = JSON.parse(check(root, format, { CI_PROJECT_DIR: workspace }).out);
    expect(other[0].location.path).toBe("Another book/chapters/chapter-04.md");
    expect(other[0].fingerprint).not.toBe(first[0].fingerprint);
  });

  test("a blank line moves the report, without resolving and reopening its findings", () => {
    const root = makeTempDir();
    fs.cpSync(path.join(examples, "the-gull-rock-light"), root, { recursive: true });
    const chapter = path.join(root, "chapters/chapter-01.md");
    const source = fs.readFileSync(chapter, "utf8");
    const prose = "One[^lost].\n\nTwo[^lost].\n\n![Chart](<map (line 12).png>)\n\nThree[^map].\n\n[^map]: First\n[^map]: Second\n";
    const report = (gap) => {
      fs.writeFileSync(chapter, `${source}\n\n${gap}${prose}`);
      return JSON.parse(check(root, format).out).filter((row) => ["missing-footnote", "unused-footnote", "invalid-image"].includes(row.check_name));
    };
    const before = report("");
    const after = report("\n");
    expect(before).toHaveLength(3);
    expect(after).toHaveLength(3);
    expect(before.find((row) => row.check_name === "missing-footnote").location.lines.begin).toBe(source.split("\n").length + 2);
    expect(before.find((row) => row.check_name === "invalid-image").location.lines.begin).toBe(source.split("\n").length + 6);
    for (const [index, row] of after.entries()) {
      expect(row.location.lines.begin).toBe(before[index].location.lines.begin + 1);
      expect(row.description).not.toBe(before[index].description);
      expect(row.fingerprint).toBe(before[index].fingerprint);
    }
  });

  test("a quoted line number is part of the value, including when a parse hint repeats it", () => {
    const root = makeTempDir();
    fs.cpSync(path.join(examples, "the-gull-rock-light"), root, { recursive: true });
    const file = path.join(root, "chapters/chapter-01.md");
    const source = fs.readFileSync(file, "utf8");
    const report = (field, code) => {
      fs.writeFileSync(file, source.replace("status: draft", field));
      return JSON.parse(check(root, format).out).find((row) => row.check_name === code);
    };
    const line = source.split("\n").findIndex((value) => value.startsWith("status:")) + 1;
    const a = report('status: "draft (line 2)"', "unsupported-value");
    const b = report('status: "draft (line 3)"', "unsupported-value");
    expect(a.location.lines.begin).toBe(line);
    expect(b.location.lines.begin).toBe(line);
    expect(b.fingerprint).not.toBe(a.fingerprint);
    const plain = report("note: Map: north (line 12)", "unquoted-value");
    const moved = report("\nnote: Map: north (line 12)", "unquoted-value");
    expect(plain.location.lines.begin).toBe(line);
    expect(moved.location.lines.begin).toBe(line + 1);
    expect(moved.fingerprint).toBe(plain.fingerprint);
    expect(check(root, ["--format", "github"]).out).toContain(`file=chapters/chapter-01.md,line=${line + 1},endLine=${line + 1},title=unquoted-value`);
    const error = report("status: &draft (line 2). The end", "unreadable-file");
    const shifted = report("\nstatus: &draft (line 2). The end", "unreadable-file");
    expect(error.location.lines.begin).toBe(line);
    expect(shifted.location.lines.begin).toBe(line + 1);
    expect(shifted.fingerprint).toBe(error.fingerprint);
    expect(check(root, ["--format", "github"]).out).toContain(`file=chapters/chapter-01.md,line=${line + 1},`);
    expect(check(root, ["--json"]).out).not.toContain("sourceLine");
  });

  test("a filename with a line number cannot move a diagnostic or hide the parser's line", () => {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Book" });
    const file = "characters/ada (line 12).md";
    const report = (source) => {
      fs.writeFileSync(path.join(root, file), source);
      return JSON.parse(check(root, format).out).find((row) => row.check_name === "unreadable-file");
    };
    expect(report("Text without frontmatter.\n".repeat(15)).location).toEqual({ path: file, lines: { begin: 1 } });
    const before = report("---\nname: &test\n---\n");
    const after = report("---\n\nname: &test\n---\n");
    expect(before.location.lines.begin).toBe(2);
    expect(after.location.lines.begin).toBe(3);
    expect(before.fingerprint).toBe(after.fingerprint);
  });

  test("GitLab can still tell apart two occurrences of the same problem on different lines", () => {
    const root = makeTempDir();
    fs.writeFileSync(path.join(root, "story.md"), "Title\nOne\nTwo\n");
    const io = memoryIo(root);
    const warnings = [2, 3].map((line) => warn("image-left-out", `story.md image map.png (line ${line}) is in footnote [^map]`, "story.md"));
    reportGitlab(io, root, { errors: [], warnings });
    const rows = JSON.parse(io.output());
    expect(rows.map((row) => row.location.lines.begin)).toEqual([2, 3]);
    expect(rows[0].fingerprint).not.toBe(rows[1].fingerprint);
  });

  test("missing reference messages from links point to the field for each kind of id", () => {
    const { root } = createStoryProject({ cwd: makeTempDir(), title: "Book" });
    const chapter = "chapters/chapter-01.md";
    const faction = "worldbuilding/factions/council.md";
    const artifact = "worldbuilding/artifacts/map.md";
    writeMarkdown(path.join(root, chapter), [
      "title: kai", "number: 1", "status: draft", "pov: kai", "characters: [kai]",
      "mentions: [kai]", "locations: [kai]", "arcs-advanced: [kai]"
    ].join("\n"));
    writeMarkdown(path.join(root, faction), "name: Council\nlocations: [kai]\nmembers: [kai]");
    writeMarkdown(path.join(root, artifact), "name: Map\nlocation: kai\nowner: kai");
    const rows = JSON.parse(check(root, format).out).filter((row) => row.check_name === "missing-reference");
    for (const [file, kind, field] of [
      [chapter, "POV character", "pov"], [chapter, "character", "characters"],
      [chapter, "character or artifact", "mentions"], [chapter, "location", "locations"],
      [chapter, "arc", "arcs-advanced"], [faction, "member", "members"], [artifact, "owner", "owner"]
    ]) {
      const row = rows.find((item) => item.location.path === file && item.description === `references missing ${kind} kai`);
      const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
      expect(lines[row.location.lines.begin - 1]).toStartWith(`${field}:`);
    }
  });

  test("each broken relationship points to its own character, even with a single-word id", () => {
    const root = makeTempDir();
    fs.cpSync(path.join(examples, "the-gull-rock-light"), root, { recursive: true });
    const file = path.join(root, "characters/ada-fenn.md");
    const source = fs.readFileSync(file, "utf8").replace("aliases: []", "aliases: [mara]").replace("locations:", [
      "  - character: lin-shao # mara",
      "    type: colleague",
      '  - character: "mara"',
      "locations:"
    ].join("\n"));
    fs.writeFileSync(file, source);
    const lines = source.split("\n");
    const rows = JSON.parse(check(root, format).out).filter((row) => row.location.path === "characters/ada-fenn.md");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const target = row.description.includes("lin-shao") ? "lin-shao" : '"mara"';
      expect(lines[row.location.lines.begin - 1]).toContain(`character: ${target}`);
    }
  });

  test("places missing and project-wide findings on story.md without losing their labels", () => {
    const workspace = makeTempDir();
    const root = path.join(workspace, "book");
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "story.md"), "---\ntitle: Book\n---\n");
    const io = memoryIo(root);
    reportGitlab(io, root, {
      errors: [
        err("missing-file", "missing.md is missing", "missing.md"),
        err("missing-file", "other.md is missing", "other.md"),
        err("unreadable-file", "story.md: Invalid value (line 2). Use key: value.", "story.md")
      ],
      warnings: [warn("no-scene-records", "no records\nfor this \"book\"")]
    }, { env: { CI_PROJECT_DIR: workspace } });
    const rows = JSON.parse(io.output());
    expect(rows.map((row) => row.description)).toEqual([
      "missing.md is missing", "other.md is missing", "Invalid value (line 2). Use key: value.", 'no records\\u000afor this "book"'
    ]);
    expect(rows.map((row) => row.location.path)).toEqual(Array(4).fill("book/story.md"));
    expect(rows.map((row) => row.location.lines.begin)).toEqual([1, 1, 2, 1]);
    expect(rows[0].fingerprint).not.toBe(rows[1].fingerprint);
  });
});
